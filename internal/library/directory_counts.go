package library

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"path/filepath"

	"modernc.org/sqlite"

	"video-rename/internal/discovery"
)

// KindCounts describes all matches before applying a type filter or pagination.
type KindCounts struct {
	All       int `json:"all"`
	Directory int `json:"directory"`
	Video     int `json:"video"`
	Image     int `json:"image"`
	Audio     int `json:"audio"`
	Other     int `json:"other"`
}

type pageKindKey struct {
	id, generation, revision int64
	query                    string
}

type pageKindCounts struct {
	key    pageKindKey
	counts KindCounts
}

func init() {
	sqlite.MustRegisterDeterministicScalarFunction("video_rename_list_kind", 1, func(_ *sqlite.FunctionContext, args []driver.Value) (driver.Value, error) {
		name, _ := args[0].(string)
		ext := filepath.Ext(name)
		// The directory filter matches one ASCII suffix, even for names that
		// contain Unicode case variants or the media helpers' list delimiter.
		for _, r := range ext {
			if r > 127 || r == '|' {
				return "other", nil
			}
		}
		switch {
		case discovery.IsVideoExtension(ext):
			return "video", nil
		case IsImage(ext):
			return "image", nil
		case IsAudio(ext):
			return "audio", nil
		default:
			return "other", nil
		}
	})
}

func readKindCounts(ctx context.Context, tx *sql.Tx, filter string, args []any) (KindCounts, error) {
	rows, err := tx.QueryContext(ctx, `SELECT CASE kind
 WHEN 'directory' THEN 'directory'
 WHEN 'file' THEN video_rename_list_kind(name)
 ELSE 'special' END, COUNT(*) FROM directory_items WHERE `+filter+` GROUP BY 1`, args...)
	if err != nil {
		return KindCounts{}, err
	}
	var c KindCounts
	for rows.Next() {
		var kind string
		var n int
		if err = rows.Scan(&kind, &n); err != nil {
			break
		}
		c.All += n
		switch kind {
		case "directory":
			c.Directory = n
		case "video":
			c.Video = n
		case "image":
			c.Image = n
		case "audio":
			c.Audio = n
		case "other":
			c.Other = n
		}
	}
	return c, errors.Join(err, rows.Err(), rows.Close())
}

// Media filters retain directories for navigation. Only regular files count
// towards the media and other badges, while All also includes special entries.
func (c KindCounts) filter(kind string) (total int, predicate string) {
	switch kind {
	case "directory":
		return c.Directory, " AND kind='directory'"
	case "file":
		return c.Video + c.Image + c.Audio + c.Other, " AND kind='file'"
	case "video":
		return c.Video + c.Directory, " AND (kind='directory' OR (kind='file' AND video_rename_list_kind(name)='video'))"
	case "image":
		return c.Image + c.Directory, " AND (kind='directory' OR (kind='file' AND video_rename_list_kind(name)='image'))"
	case "audio":
		return c.Audio + c.Directory, " AND (kind='directory' OR (kind='file' AND video_rename_list_kind(name)='audio'))"
	case "other":
		return c.Other, " AND kind='file' AND video_rename_list_kind(name)='other'"
	default:
		return c.All, ""
	}
}

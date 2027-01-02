package job

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"strings"

	"video-rename/internal/config"
	"video-rename/internal/discovery"
	"video-rename/internal/domain"
	"video-rename/internal/model"
	"video-rename/internal/sampling"
	"video-rename/internal/storage"
	"video-rename/internal/systemsetting"
)

// Create queues a run, or returns the run already created with the same
// request key when the key was used for exactly the same request.
func (m *Manager) Create(ctx context.Context, r Request, source string, plan int64) (int64, error) {
	m.createMu.Lock()
	defer m.createMu.Unlock()
	if len(r.Targets) == 0 || len(r.Key) < 8 || len(r.Key) > 180 {
		return 0, domain.Invalid(domain.FieldError{Path: "targets", Reason: "selection_required"}, domain.FieldError{Path: "key", Reason: "invalid"})
	}
	if r.Task == "" {
		r.Task = "rename"
	}
	if r.Task != "rename" && r.Task != "extract" {
		return 0, domain.InvalidField("task", "invalid_choice")
	}
	if r.Task == "extract" {
		r.ModelConfigID = 0
	}
	// Normalize scopes without scanning them. Overlapping recursive targets are redundant.
	index := newScopeIndex(m.db)
	normalized, err := index.normalize(ctx, r.Targets, r.Recursive)
	if err != nil {
		return 0, err
	}
	r.Targets = normalized
	if err = validateRetryOperations(r, source, plan); err != nil {
		return 0, err
	}
	renameOnly := len(r.SavedRenames) > 0 && len(r.SavedRenames) == len(r.Targets)
	if renameOnly {
		r.ModelConfigID = 0
	}
	if r.Task == "rename" && !renameOnly && r.ModelConfigID == 0 {
		if r.ModelConfigID, err = (model.New(m.db)).DefaultID(ctx); err != nil {
			return 0, err
		}
	}
	if existing, found, err := m.existingRun(ctx, r); err != nil || found {
		return existing, err
	}
	if err = m.checkOverlap(ctx, r, index); err != nil {
		return 0, err
	}
	for entry, operation := range r.RetryOperations {
		if err := m.Library.CheckAutomaticRetry(ctx, entry, operation); err != nil {
			return 0, err
		}
	}
	if !renameOnly {
		if _, _, err = m.Tools(); err != nil {
			return 0, err
		}
	}
	for _, id := range r.Targets {
		e, err := index.get(ctx, id)
		if err != nil {
			return 0, err
		}
		if _, saved := r.SavedRenames[id]; saved && e.kind != "file" {
			return 0, domain.InvalidField("", "invalid_retry_request")
		}
		if e.kind != "directory" && (e.kind != "file" || !discovery.IsVideoExtension(e.name)) {
			return 0, domain.Fail(domain.KindInvalid, domain.Failure{Reason: domain.ReasonTargetNotRunnable, Message: "only directories and video files can run"})
		}
	}
	var cfg config.TaskConfig
	var frameSnapshot []byte
	if !renameOnly {
		frames, err := sampling.New(m.db).Get(ctx)
		if err != nil {
			return 0, err
		}
		frameSnapshot, err = json.Marshal(frames)
		if err != nil {
			return 0, err
		}
		cfg.Sampling, cfg.Images = frames.Sampling, frames.Images
	}
	var prompt model.Profile
	var modelSnapshot string
	var retry retryPolicy
	if r.Task == "rename" && !renameOnly {
		if prompt, modelSnapshot, err = m.freezeModel(ctx, r.ModelConfigID, &cfg); err != nil {
			return 0, err
		}
		retry, err = m.freezeRetry(ctx, r.ModelConfigID)
		if err != nil {
			return 0, err
		}
	}
	retry.SavedRenames = maps.Clone(r.SavedRenames)
	retry.RetryOperations = maps.Clone(r.RetryOperations)
	retryRaw, err := json.Marshal(retry)
	if err != nil {
		return 0, err
	}
	targets, err := json.Marshal(r.Targets)
	if err != nil {
		return 0, fmt.Errorf("encode run targets: %w", err)
	}
	summary, err := runConfigSummary(r.Task, &cfg, retry)
	if err != nil {
		return 0, fmt.Errorf("encode run settings: %w", err)
	}
	return storage.WriteValue(ctx, m.db, func(tx *sql.Tx) (int64, error) {
		limits, err := systemsetting.ReadBatchLimits(tx.QueryRowContext(ctx, "SELECT policy FROM system_settings WHERE id=1"))
		if err != nil {
			return 0, err
		}
		var waiting int
		if err = tx.QueryRowContext(ctx, "SELECT count(*) FROM runs WHERE status='queued' OR (status='paused' AND started='')").Scan(&waiting); err != nil {
			return 0, err
		}
		if waiting >= limits.WaitingBatchLimit {
			return 0, domain.Fail(domain.KindTooMany, domain.Failure{Reason: domain.ReasonWaitingRunsFull, Message: "waiting run limit reached", Details: map[string]any{"limit": limits.WaitingBatchLimit}})
		}
		res, err := tx.ExecContext(ctx, "INSERT INTO runs(source,targets,recursive,status,created,request_key,plan,config_summary,model_config_id,model_config_title,prompt_body,model_snapshot,sampling_snapshot,task,retry_snapshot) VALUES(?,?,?,'queued',?,?,?,?,?,?,?,?,?,?,?)", source, string(targets), r.Recursive, storage.Now(), r.Key, plan, summary, prompt.ID, prompt.Title, prompt.Body, modelSnapshot, string(frameSnapshot), r.Task, string(retryRaw))
		if err != nil {
			return 0, err
		}
		return res.LastInsertId()
	})
}

// validateRetryOperations only allows saved names for explicit file targets.
// Success retries must additionally identify every operation they replace.
func validateRetryOperations(r Request, source string, plan int64) error {
	if len(r.SavedRenames) > 0 {
		if r.Task != "rename" || r.Recursive || source != "manual" || plan != 0 || len(r.RetryOperations) != 0 {
			return domain.InvalidField("", "invalid_retry_request")
		}
		remaining := len(r.SavedRenames)
		for _, id := range r.Targets {
			if _, ok := r.SavedRenames[id]; ok {
				remaining--
			}
		}
		if remaining != 0 {
			return domain.InvalidField("", "invalid_retry_request")
		}
	}
	if len(r.RetryOperations) == 0 {
		return nil
	}
	if r.Task != "rename" || r.Recursive || source != "manual" || plan != 0 || len(r.RetryOperations) != len(r.Targets) {
		return domain.Fail(domain.KindInvalid, domain.Failure{Reason: domain.ReasonRetryScopeInvalid, Message: "success record retries only apply to chosen video files"})
	}
	for _, entry := range r.Targets {
		if r.RetryOperations[entry] <= 0 {
			return domain.Fail(domain.KindInvalid, domain.Failure{Reason: domain.ReasonRetryOperationMissing, Message: "success record retry lacks its naming operation"})
		}
	}
	return nil
}

// existingRun finds the run created earlier with r's request key. Reusing a key
// for a different request is an error rather than a second run.
func (m *Manager) existingRun(ctx context.Context, r Request) (id int64, found bool, err error) {
	var oldTargets, oldTask, oldRetryRaw string
	var oldRecursive bool
	var oldModelConfigID int64
	err = m.db.View(ctx, func(tx *sql.Tx) error {
		return tx.QueryRowContext(ctx, "SELECT id,targets,recursive,model_config_id,task,retry_snapshot FROM runs WHERE request_key=?", r.Key).Scan(&id, &oldTargets, &oldRecursive, &oldModelConfigID, &oldTask, &oldRetryRaw)
	})
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	var oldRetry retryPolicy
	if oldRetryRaw != "" {
		if err := json.Unmarshal([]byte(oldRetryRaw), &oldRetry); err != nil {
			return 0, false, err
		}
	}
	current, err := json.Marshal(r.Targets)
	if err != nil {
		return 0, false, fmt.Errorf("encode run targets: %w", err)
	}
	if oldTargets != string(current) || oldRecursive != r.Recursive || oldModelConfigID != r.ModelConfigID || oldTask != r.Task || !maps.Equal(oldRetry.RetryOperations, r.RetryOperations) || !maps.Equal(oldRetry.SavedRenames, r.SavedRenames) {
		return 0, false, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonIdempotencyKeyReused, Message: "request key is used by a different request"})
	}
	return id, true, nil
}

// freezeModel loads the chosen model configuration into cfg and returns the
// snapshot the run replays.
func (m *Manager) freezeModel(ctx context.Context, id int64, cfg *config.TaskConfig) (model.Profile, string, error) {
	prompt, err := (model.New(m.db)).Get(ctx, id)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return prompt, "", domain.Fail(domain.KindNotFound, domain.Failure{Reason: domain.ReasonModelConfigNotFound, Message: "model configuration does not exist"})
		}
		return prompt, "", fmt.Errorf("load model configuration: %w", err)
	}
	if err = prompt.Validate(); err != nil {
		return prompt, "", err
	}
	fixed, err := (systemsetting.New(m.db)).FixedPrompt(ctx)
	if err != nil {
		return prompt, "", err
	}
	// The fixed prompt rides below the selected prompt as a hard constraint;
	// the snapshot stores the combined text so the run replays exactly what
	// was sent, regardless of later edits to the library or the fixed part.
	prompt.Body = strings.TrimRight(prompt.Body, "\n") + "\n\n" + strings.TrimRight(fixed, "\n")
	if err = cfg.ApplyModel(prompt.ServerConfig, prompt.Body); err != nil {
		return prompt, "", domain.Fail(domain.KindInvalid, domain.Failure{Reason: domain.ReasonModelConfigIncomplete, Message: "model configuration is incomplete"}).Wrap(err)
	}
	snapshot, err := (model.New(m.db)).Snapshot(prompt)
	return prompt, snapshot, err
}

// runConfigSummary is the credential-free configuration shown in batch details.
func runConfigSummary(task string, cfg *config.TaskConfig, retry retryPolicy) (string, error) {
	if task == "extract" {
		summary, err := json.Marshal(map[string]any{"sampling": cfg.Sampling, "images": cfg.Images})
		return string(summary), err
	}
	if len(retry.SavedRenames) > 0 && cfg.Server.Model == "" {
		summary, err := json.Marshal(map[string]any{"saved_renames": len(retry.SavedRenames)})
		return string(summary), err
	}
	roles := []string{"system", "user"}
	systemLocation := "messages"
	if cfg.Server.Protocol == "anthropic" {
		roles = []string{"user"}
		systemLocation = "top_level"
	}
	tokenParameter := "max_tokens"
	if cfg.Server.Provider == "openai" {
		tokenParameter = "max_completion_tokens"
	}
	summary, err := json.Marshal(map[string]any{"saved_renames": len(retry.SavedRenames), "retry_enabled": retry.Enabled, "retry_count": retry.Count, "fallback_model_title": retry.FallbackTitle, "failure_keywords": retry.FailureKeywords, "model": cfg.Server.Model, "provider": cfg.Server.Provider, "base_url": cfg.Server.BaseURL, "protocol": cfg.Server.Protocol, "omit_temperature": cfg.Server.OmitTemperature, "thinking": cfg.Server.Thinking, "thinking_adapter": cfg.Server.ThinkingAdapter, "thinking_effort": cfg.Server.ThinkingEffort, "thinking_budget": cfg.Server.ThinkingBudget, "prompt_hash": cfg.PromptHash(), "sampling": cfg.Sampling, "images": cfg.Images, "workers": cfg.Workers, "temperature": cfg.Server.Temperature, "max_tokens": cfg.Server.MaxTokens, "token_parameter": tokenParameter, "stream": false, "message_roles": roles, "system_location": systemLocation})
	return string(summary), err
}

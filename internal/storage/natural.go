package storage

import (
	"strings"

	"modernc.org/sqlite"
)

func init() { sqlite.MustRegisterCollationUtf8("NATURAL_NAME", naturalName) }

func isASCII(s string) bool {
	for i := range len(s) {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}

func lowerASCII(c byte) byte {
	if c >= 'A' && c <= 'Z' {
		return c + ('a' - 'A')
	}
	return c
}

// Compare digit runs without integer conversion, including arbitrarily long numbers.
func naturalName(a, b string) int {
	if isASCII(a) && isASCII(b) {
		return naturalNameASCII(a, b)
	}
	return naturalNameCompare(strings.ToLower(a), strings.ToLower(b), a, b)
}

func naturalNameASCII(a, b string) int {
	for i, j := 0, 0; ; {
		if i == len(a) || j == len(b) {
			if i == len(a) && j == len(b) {
				return strings.Compare(a, b)
			}
			if i == len(a) {
				return -1
			}
			return 1
		}
		ca, cb := a[i], b[j]
		if ca >= '0' && ca <= '9' && cb >= '0' && cb <= '9' {
			x, y := i, j
			for i < len(a) && a[i] >= '0' && a[i] <= '9' {
				i++
			}
			for j < len(b) && b[j] >= '0' && b[j] <= '9' {
				j++
			}
			lx, ly := x, y
			for lx < i && a[lx] == '0' {
				lx++
			}
			for ly < j && b[ly] == '0' {
				ly++
			}
			if i-lx < j-ly {
				return -1
			}
			if i-lx > j-ly {
				return 1
			}
			if c := strings.Compare(a[lx:i], b[ly:j]); c != 0 {
				return c
			}
		} else {
			la, lb := lowerASCII(ca), lowerASCII(cb)
			if la < lb {
				return -1
			}
			if la > lb {
				return 1
			}
			i++
			j++
		}
	}
}

func naturalNameCompare(left, right, a, b string) int {
	for i, j := 0, 0; ; {
		if i == len(left) || j == len(right) {
			if c := strings.Compare(left[i:], right[j:]); c != 0 {
				return c
			}
			return strings.Compare(a, b)
		}
		if left[i] >= '0' && left[i] <= '9' && right[j] >= '0' && right[j] <= '9' {
			x, y := i, j
			for i < len(left) && left[i] >= '0' && left[i] <= '9' {
				i++
			}
			for j < len(right) && right[j] >= '0' && right[j] <= '9' {
				j++
			}
			l, r := strings.TrimLeft(left[x:i], "0"), strings.TrimLeft(right[y:j], "0")
			if len(l) < len(r) {
				return -1
			}
			if len(l) > len(r) {
				return 1
			}
			if c := strings.Compare(l, r); c != 0 {
				return c
			}
		} else {
			if left[i] < right[j] {
				return -1
			}
			if left[i] > right[j] {
				return 1
			}
			i++
			j++
		}
	}
}

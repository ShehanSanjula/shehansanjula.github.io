import argparse
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path


def compute_target_year(ref_date: date) -> int:
    return ref_date.year + (1 if ref_date.month >= 11 else 0)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Update copyright year across repository files (rolls over Nov 1)."
    )
    parser.add_argument(
        "--date",
        help="Optional reference date in YYYY-MM-DD format (defaults to today UTC).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show which files would be updated without modifying them.",
    )
    args = parser.parse_args()

    if args.date:
        try:
            ref_date = date.fromisoformat(args.date)
        except ValueError as exc:
            print(f"Invalid --date value '{args.date}': {exc}", file=sys.stderr)
            return 2
    else:
        ref_date = datetime.now(timezone.utc).date()

    target_year = compute_target_year(ref_date)
    print(f"Reference date: {ref_date.isoformat()}")
    print(f"Target copyright year: {target_year}")

    repo_root = Path(__file__).resolve().parents[2]

    file_patterns = {
        "LICENSE": [
            (r"(Copyright \(c\) 2018-)\d{4}(, Shehan Sanjula)", rf"\g<1>{target_year}\g<2>"),
        ],
        "README.md": [
            (r"(Copyright \(c\) 2018-)\d{4}(, Shehan Sanjula)", rf"\g<1>{target_year}\g<2>"),
        ],
        "index.html": [
            (r'(&copy; 2018-<span id="copyright-year">)\d{4}(</span>)', rf"\g<1>{target_year}\g<2>"),
            (r"(Math\.max\()\d{4}(, now\.getFullYear\(\))", rf"\g<1>{target_year}\g<2>"),
        ],
        "404.html": [
            (r'(&copy; 2018-<span id="copyright-year">)\d{4}(</span>)', rf"\g<1>{target_year}\g<2>"),
            (r"(Math\.max\()\d{4}(, now\.getFullYear\(\))", rf"\g<1>{target_year}\g<2>"),
        ],
    }

    updated_files = []
    missing_patterns = []

    for rel_path, patterns in file_patterns.items():
        path = repo_root / rel_path
        if not path.is_file():
            missing_patterns.append(f"{rel_path}: file not found")
            continue

        with path.open("r", encoding="utf-8", newline="") as f:
            original = f.read()

        updated = original
        for pattern, replacement in patterns:
            updated, count = re.subn(pattern, replacement, updated)
            if count == 0:
                missing_patterns.append(f"{rel_path}: pattern not found: {pattern}")

        if updated != original:
            updated_files.append(rel_path)
            if args.dry_run:
                print(f"[DRY RUN] Would update: {rel_path}")
            else:
                with path.open("w", encoding="utf-8", newline="") as f:
                    f.write(updated)
                print(f"Updated: {rel_path}")
        else:
            print(f"Already up to date: {rel_path}")

    if missing_patterns:
        print("Error: one or more expected patterns were not found:", file=sys.stderr)
        for msg in missing_patterns:
            print(f"  - {msg}", file=sys.stderr)
        return 1

    action = "would be updated" if args.dry_run else "updated"
    print(f"Summary: {len(updated_files)} file(s) {action}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

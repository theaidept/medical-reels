#!/bin/bash
# Saves the database and the stored videos. Usage: backup.sh FOLDER   (run it daily, and keep FOLDER on another machine)
# To restore: pg_restore --clean --if-exists -d "$DATABASE_URL" FOLDER/database-DATE.dump, then copy FOLDER/files back to DATA_DIR.
set -euo pipefail
cd "$(dirname "$0")/.."
to=${1:?Give a folder to save into}
db=${DATABASE_URL:-postgres://reels:reels@localhost:5432/reels}
mkdir -p "$to/files"
name="$to/database-$(date -u +%Y%m%d-%H%M%S).dump"
pg_dump --format=custom --file="$name.part" "$db"
mv "$name.part" "$name"
# The speech model can be downloaded again. Files are copied after the database, so every file it lists is included.
# tar answers 1 when a file changed while it was read, such as a video still being made. The next backup picks it up.
{ tar -C "${DATA_DIR:-data}" --exclude=./models -cf - . || [ $? -eq 1 ]; } | tar -C "$to/files" -xf -
echo "Saved $name and $(find "$to/files" -type f | wc -l) files"

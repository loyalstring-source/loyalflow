#!/usr/bin/env bash
# Copy the newest database backup AND the uploaded files off the server. Run from cron on the server, e.g. daily at 03:00:
#   0 3 * * * /opt/loyalflow/scripts/backup-offsite.sh >> /var/log/loyalflow-backup.log 2>&1
# Requires rclone configured with a remote named "offsite" (an S3 bucket, OneDrive, Google Drive and others all work).
#
# What is copied:
#   backups/*.sqlite  the nightly database copy (the newest one; copies older than 60 days are removed off-site)
#   every other folder in the data volume: vault/ (private files: bills, medical papers, punch photos, knowledge base and
#   sales documents, policies), uploads/, cv/, products/ and any added later
# The database alone is not enough to restore LoyalFlow: without these folders every attached file is lost.
# Not copied: .env and session.secret. Keep a copy of .env in the company password manager.
set -e
VOLUME=$(docker volume inspect loyalflow_loyalflow-data -f '{{.Mountpoint}}')
LATEST=$(ls -t "$VOLUME"/backups/*.sqlite | head -1)
echo "$(date -Is) uploading $LATEST"
rclone copy "$LATEST" offsite:loyalflow-backups/
rclone delete --min-age 60d offsite:loyalflow-backups/
# every folder of uploaded files in the data volume (vault, uploads, cv, products and any added later), except the backups folder
for PATH_ in "$VOLUME"/*/; do
  DIR=$(basename "$PATH_")
  [ "$DIR" = "backups" ] && continue
  echo "$(date -Is) copying $DIR"
  # "copy", not "sync": a file deleted on the server by mistake stays in the off-site copy
  rclone copy "$VOLUME/$DIR" "offsite:loyalflow-files/$DIR"
done
echo "$(date -Is) done"

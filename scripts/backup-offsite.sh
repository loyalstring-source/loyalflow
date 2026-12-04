#!/usr/bin/env bash
# Copy the newest database backup AND the uploaded files off the server. Run from cron on the server, e.g. daily at 03:00:
#   0 3 * * * /opt/loyalflow/scripts/backup-offsite.sh >> /var/log/loyalflow-backup.log 2>&1
# Requires rclone configured with a remote named "offsite" (an S3 bucket, OneDrive, Google Drive and others all work).
#
# What is copied:
#   backups/*.sqlite  the nightly database copy (the newest one; copies older than 60 days are removed off-site)
#   vault/            private files: CVs, bills, medical papers, punch photos, knowledge base and sales documents, policies
#   uploads/          other uploaded files
# The database alone is not enough to restore LoyalFlow: without vault/ and uploads/ every attached file is lost.
set -e
VOLUME=$(docker volume inspect loyalflow_loyalflow-data -f '{{.Mountpoint}}')
LATEST=$(ls -t "$VOLUME"/backups/*.sqlite | head -1)
echo "$(date -Is) uploading $LATEST"
rclone copy "$LATEST" offsite:loyalflow-backups/
rclone delete --min-age 60d offsite:loyalflow-backups/
for DIR in vault uploads; do
  if [ -d "$VOLUME/$DIR" ]; then
    echo "$(date -Is) copying $DIR"
    # "copy", not "sync": a file deleted on the server by mistake stays in the off-site copy
    rclone copy "$VOLUME/$DIR" "offsite:loyalflow-files/$DIR"
  fi
done
echo "$(date -Is) done"

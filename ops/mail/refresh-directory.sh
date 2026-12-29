#!/bin/sh
# Install root-owned and invoke from a root timer. Preserve the last good map on error.
set -eu
umask 077
cd /etc/postfix
temp=$(mktemp ./luna-directory.XXXXXX)
trap 'rm -f "$temp" "$temp.db"' EXIT
runuser -u lunamail -- /usr/bin/python3 -IB /opt/luna-mail/luna_mail.py directory > "$temp"
test -s "$temp"
postmap "hash:$temp"
chown root:postfix "$temp.db"
chmod 0640 "$temp.db"
mv "$temp.db" luna_recipients.db

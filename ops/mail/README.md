# Luna Mail external transport

This package is for a dedicated, company-controlled Linux host with Postfix, systemd and Python 3.11 or later. The portal stays internal until a production operator enables the transport. The worker uses HTTPS to reach the portal and local Postfix for SMTP. It needs no database credentials. It does not change the portal's existing transactional mail.

## Before commissioning

- Confirm ownership of a stable public IP with inbound and outbound TCP 25, reverse DNS control, and a separate hostname such as smtp.lunadynamic.com. Publish matching forward and reverse records and obtain a TLS certificate. Do not reuse a hostname serving a web application.
- Export the current DNS settings and inventory all Zoho users, aliases, catch-alls, forwarding rules, shared mailboxes and senders. Compare them with Luna's directory. Resolve any overlap before routing mail. Back up existing mailbox data separately. The worker imports no historic mail.
- Configure Postfix TLS, local DKIM signing (including non-SMTP submissions), spam and malware screening, DMARC verification, inbound limits and monitored postmaster and abuse destinations. Restrict relay to loopback and authorized local submission. Use a single SPF record authorizing all active senders, a separate DKIM selector and staged DMARC reporting. Check the [sender guidelines](https://support.google.com/mail/answer/81126) and [Postfix pipe documentation](https://manpages.debian.org/trixie/postfix/pipe.8.en.html).
- Keep the Zoho MX records until migration is coordinated. Different MX priorities do not split recipients. If Zoho remains authoritative, route only verified Luna recipients to this machine through a dedicated route with loop prevention. If retiring Zoho, provide explicit handling for every existing address before a full MX switch. The example below assumes all incoming addresses on this host are covered by the recipient map or separate local aliases.

## Install the bridge

Create a dedicated system user and group called lunamail without login or sudo access. Install luna_mail.py and refresh-directory.sh root-owned, mode 0755, under /opt/luna-mail. Install both luna-send units in /etc/systemd/system and reload systemd. The directory script requires Postfix hash maps and runuser. Confirm with postconf -m. Keep the sender timer stopped during setup.

Generate a random 32-byte token encoded as 64 hexadecimal characters using a secret manager. Put it in /etc/luna-mail/token owned by root:lunamail with mode 0640 and in the production portal secret LUNA_MAIL_TOKEN. Never include tokens in source, command arguments, browser code or logs. Exclude this endpoint from interactive browser challenges while retaining HTTPS. The worker will not follow redirects.

Open Luna Mail once to provision the directory. Run the following checks before enabling delivery.

    python3 -B ops/mail/test_transport.py
    runuser -u lunamail -- /usr/bin/python3 -IB /opt/luna-mail/luna_mail.py directory
    /opt/luna-mail/refresh-directory.sh

Schedule refresh-directory.sh as root every five minutes and after account changes. Alert on errors. The script leaves the last successful map intact on failure. Only enabled current addresses appear. Old reservations do not deliver mail.

## Postfix integration

Merge the following into a dedicated server configuration after resolving any other domains, aliases and mailboxes. Do not put the virtual domain in mydestination. Use a separate hostname for the server itself.

    # main.cf
    myhostname = smtp.lunadynamic.com
    mynetworks = 127.0.0.0/8 [::1]/128
    smtpd_relay_restrictions = permit_mynetworks, reject_unauth_destination
    smtpd_reject_unlisted_recipient = yes
    virtual_mailbox_domains = lunadynamic.com
    virtual_mailbox_maps = hash:/etc/postfix/luna_recipients
    virtual_transport = luna:
    luna_destination_recipient_limit = 1
    message_size_limit = 6400000

    # master.cf
    luna unix - n n - 5 pipe
      flags=Xhu user=lunamail argv=/usr/bin/python3 -IB /opt/luna-mail/luna_mail.py receive ${recipient}

Run postfix check, reload, verify valid and invalid recipient lookups and confirm relay denial. Verify filtering before public acceptance. The portal displays plain text, labels external messages and rejects inbound From headers claiming the Luna domain. Deliveries use the SMTP envelope recipient. Incoming MIME is limited to 50,000 text characters and five nonempty files totaling 4 MiB. The parser supports common ASCII addresses and plain text or HTML converted to text. Unsupported messages can bounce. Monitor Postfix delivery failures. Duplicate retries of the same raw message for one recipient use a stable ID.

## Activate and recover

1. Set LUNA_EXTERNAL_RECEIVE=true in the production portal and redeploy only after the receiver is ready. Verify a controlled inbound delivery before changing public routing.
2. Set LUNA_EXTERNAL_SEND=true and redeploy after DNS, signing and return routing are ready. Start systemctl enable --now luna-send.timer. This exposes external sending to every active team mailbox, limited to 100 external recipients per account per clock hour. Verify a round trip with authorized test addresses including attachments. Mixed sends deliver internal copies in the portal and list only external recipients in the Internet message.
3. Monitor systemd logs, Postfix mailq, bounces and authentication reports. Submitted means accepted by Postfix. The remote recipient may still reject it. A lost acknowledgement marks a claim uncertain after 15 minutes on the next poll. Check server logs by the Luna message UUID in Message-ID before considering a resend.
4. To pause outbound delivery, stop the timer and disable LUNA_EXTERNAL_SEND in production. Review the Postfix queue separately. For inbound rollback restore previous routing, allow DNS caches and queues to drain and only then disable LUNA_EXTERNAL_RECEIVE. Rotate the transport token on both ends after a suspected exposure.

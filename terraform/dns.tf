# Defensive anti-spoofing DNS records until the pineroot.net static gatehouse
# and you@pineroot.net X25519 + Amazon SES mail bridge go live.

resource "cloudflare_dns_record" "null_mx" {
  zone_id  = var.cloudflare_zone_id
  name     = "pineroot.net"
  type     = "MX"
  priority = 0
  content  = "."
  ttl      = 1
  proxied  = false
  comment  = "RFC 7505 Null MX until X25519 inbound mail bridge is deployed"
}

resource "cloudflare_dns_record" "spf_deny" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "TXT"
  content = "\"v=spf1 -all\""
  ttl     = 1
  proxied = false
  comment = "Reject unauthorized senders until Amazon SES outbound is enabled"
}

resource "cloudflare_dns_record" "dmarc_reject" {
  zone_id = var.cloudflare_zone_id
  name    = "_dmarc.pineroot.net"
  type    = "TXT"
  content = "\"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s;\""
  ttl     = 1
  proxied = false
  comment = "Strict DMARC anti-spoofing policy for pineroot.net"
}

resource "cloudflare_dns_record" "dkim_wildcard_revoke" {
  zone_id = var.cloudflare_zone_id
  name    = "*._domainkey.pineroot.net"
  type    = "TXT"
  content = "\"v=DKIM1; p=\""
  ttl     = 1
  proxied = false
  comment = "Revoke forged DKIM selectors until SES DKIM records are added"
}

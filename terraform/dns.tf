# GitHub Pages apex A/AAAA and www CNAME records for pineroot.net, plus
# Resend outbound DKIM/SPF records and defensive anti-spoofing mail records
# ahead of the you@pineroot.net X25519 inbound mail bridge.

resource "cloudflare_dns_record" "pages_a_108" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "A"
  content = "185.199.108.153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv4 anycast address 1"
}

resource "cloudflare_dns_record" "pages_a_109" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "A"
  content = "185.199.109.153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv4 anycast address 2"
}

resource "cloudflare_dns_record" "pages_a_110" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "A"
  content = "185.199.110.153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv4 anycast address 3"
}

resource "cloudflare_dns_record" "pages_a_111" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "A"
  content = "185.199.111.153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv4 anycast address 4"
}

resource "cloudflare_dns_record" "pages_aaaa_8000" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "AAAA"
  content = "2606:50c0:8000::153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv6 anycast address 1"
}

resource "cloudflare_dns_record" "pages_aaaa_8001" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "AAAA"
  content = "2606:50c0:8001::153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv6 anycast address 2"
}

resource "cloudflare_dns_record" "pages_aaaa_8002" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "AAAA"
  content = "2606:50c0:8002::153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv6 anycast address 3"
}

resource "cloudflare_dns_record" "pages_aaaa_8003" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "AAAA"
  content = "2606:50c0:8003::153"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages IPv6 anycast address 4"
}

resource "cloudflare_dns_record" "www" {
  zone_id = var.cloudflare_zone_id
  name    = "www.pineroot.net"
  type    = "CNAME"
  content = "the-pineroot-network.github.io"
  ttl     = 1
  proxied = true
  comment = "GitHub Pages www subdomain CNAME"
}

moved {
  from = cloudflare_dns_record.null_mx
  to   = cloudflare_dns_record.inbound_mx
}

resource "cloudflare_dns_record" "inbound_mx" {
  zone_id  = var.cloudflare_zone_id
  name     = "pineroot.net"
  type     = "MX"
  priority = 0
  content  = "receive.forge.rmta.net"
  ttl      = 1
  proxied  = false
  comment  = "Resend inbound receiving MX forwarding to zero-plaintext X25519 mail bridge"
}

resource "cloudflare_dns_record" "inbound_webhook_a" {
  count   = nonsensitive(var.inbound_mail_bridge_ipv4 != "") ? 1 : 0
  zone_id = var.cloudflare_zone_id
  name    = "inbound.pineroot.net"
  type    = "A"
  content = var.inbound_mail_bridge_ipv4
  ttl     = 1
  proxied = false
  comment = "DNS-only ACME TLS endpoint for Resend Svix inbound mail webhooks"
}

resource "cloudflare_dns_record" "inbound_webhook_aaaa" {
  count   = nonsensitive(var.inbound_mail_bridge_ipv6 != "") ? 1 : 0
  zone_id = var.cloudflare_zone_id
  name    = "inbound.pineroot.net"
  type    = "AAAA"
  content = var.inbound_mail_bridge_ipv6
  ttl     = 1
  proxied = false
  comment = "DNS-only IPv6 ACME TLS endpoint for Resend Svix inbound mail webhooks"
}

resource "cloudflare_dns_record" "spf_deny" {
  zone_id = var.cloudflare_zone_id
  name    = "pineroot.net"
  type    = "TXT"
  content = "\"v=spf1 -all\""
  ttl     = 1
  proxied = false
  comment = "Reject direct apex senders; outbound mail uses Resend send.pineroot.net return-path"
}

resource "cloudflare_dns_record" "dmarc_reject" {
  zone_id = var.cloudflare_zone_id
  name    = "_dmarc.pineroot.net"
  type    = "TXT"
  content = "\"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=r;\""
  ttl     = 1
  proxied = false
  comment = "Strict DMARC anti-spoofing policy with subdomain return-path SPF alignment"
}

resource "cloudflare_dns_record" "dkim_wildcard_revoke" {
  zone_id = var.cloudflare_zone_id
  name    = "*._domainkey.pineroot.net"
  type    = "TXT"
  content = "\"v=DKIM1; p=\""
  ttl     = 1
  proxied = false
  comment = "Revoke unconfigured DKIM selectors on pineroot.net"
}

resource "cloudflare_dns_record" "resend_dkim" {
  zone_id = var.cloudflare_zone_id
  name    = "resend._domainkey.pineroot.net"
  type    = "TXT"
  content = "\"p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCXtfU4U9X3JntFQ1NRDyvGcBtGWCLJfMihv7JE6OXa4b+yfThCSjJfU4VM5qOXtyTsDTU8KAAvcJ/4D4Pweye+hiAt8u7c/5W7T0RfAnbwvjkzILsst5efbDmkeYvI5qN6rrVmIbQU9Myxw6xlI8cakaYBfrqioFu3PoHgR1Ad7wIDAQAB\""
  ttl     = 1
  proxied = false
  comment = "Resend DKIM public key for pineroot.net outbound mail"
}

resource "cloudflare_dns_record" "resend_spf_rsend" {
  zone_id = var.cloudflare_zone_id
  name    = "rsend.pineroot.net"
  type    = "CNAME"
  content = "rsend.forge.rmta.net"
  ttl     = 1
  proxied = false
  comment = "Resend return-path and SPF CNAME (rsend)"
}

resource "cloudflare_dns_record" "resend_spf_send" {
  zone_id = var.cloudflare_zone_id
  name    = "send.pineroot.net"
  type    = "CNAME"
  content = "send.forge.rmta.net"
  ttl     = 1
  proxied = false
  comment = "Resend return-path and SPF CNAME (send)"
}

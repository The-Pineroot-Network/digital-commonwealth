variable "github_owner" {
  type        = string
  description = "GitHub user or organization that owns the repository."
  default     = "The-Pineroot-Network"
}

variable "github_repository_name" {
  type        = string
  description = "GitHub repository name."
  default     = "digital-commonwealth"
}

variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account ID for The Pineroot Network."
  default     = "f19717510925961215e2301da81c4842"
}

variable "cloudflare_zone_id" {
  type        = string
  description = "Cloudflare zone ID for pineroot.net."
  default     = "7206fbf482264936df3b8f640b0d0bae"
}

variable "pages_site_url" {
  type        = string
  description = "Published documentation URL shown on the GitHub organization and repository profiles."
  default     = "https://pineroot.net"
}

variable "github_org_billing_email" {
  type        = string
  description = "Organization billing email populated dynamically in CI so private addresses stay out of public HCL."
  default     = "redacted@pineroot.invalid"
  sensitive   = true
}

variable "inbound_mail_bridge_ipv4" {
  type        = string
  description = "IPv4 address of the zero-plaintext inbound mail webhook host, populated from a sealed Actions secret so live operator addresses stay out of public HCL."
  default     = ""
  sensitive   = true
}

variable "inbound_mail_bridge_ipv6" {
  type        = string
  description = "IPv6 address of the zero-plaintext inbound mail webhook host, populated from a sealed Actions secret so live operator addresses stay out of public HCL."
  default     = ""
  sensitive   = true
}

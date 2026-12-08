variable "account_id" {
  type        = string
  description = "Cloudflare account ID passed via TF_VAR_account_id. Never commit credentials."
  default     = "00000000000000000000000000000000"
}

variable "r2_location" {
  type        = string
  description = "R2 bucket location hint such as WNAM, ENAM, WEUR, EEUR or APAC."
  default     = "WNAM"
}

variable "resource_prefix" {
  type        = string
  description = "Prefix applied to R2 bucket names and the D1 database name."
  default     = "commonwealth"
}

variable "github_owner" {
  type        = string
  description = "GitHub user or organization that owns the repository."
  default     = "a-schaefers"
}

variable "github_repository_name" {
  type        = string
  description = "GitHub repository name."
  default     = "digital-commonwealth"
}

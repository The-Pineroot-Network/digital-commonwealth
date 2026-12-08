terraform {
  required_version = ">= 1.16.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.24"
    }
    github = {
      source  = "integrations/github"
      version = "~> 6.13"
    }
  }

  # Operators create the R2 state bucket out-of-band before running terraform init.
  # A state store managed inside the state it holds cannot bootstrap or recover itself.
  # Terraform state records account metadata and outputs, so treat the state bucket as a secret.
  # Supply bucket and endpoints via -backend-config=backend.hcl so offline validation runs without account endpoints in git.
  backend "s3" {
    region                      = "auto"
    key                         = "digital-commonwealth/terraform.tfstate"
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
    use_lockfile                = true
  }
}

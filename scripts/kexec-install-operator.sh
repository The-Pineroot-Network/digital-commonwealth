#!/usr/bin/env bash
set -euo pipefail

# Converts a fresh x86_64 Debian or Ubuntu VPS (>= 2 GB RAM, SSH root@<ipv4>)
# to declarative NixOS running commonwealth-operator without requiring nix on
# the operator workstation.

KEXEC_TARBALL_URL="https://github.com/nix-community/nixos-images/releases/latest/download/nixos-kexec-installer-noninteractive-x86_64-linux.tar.gz"

HOST_IP=""
HOSTNAME_VAL="pineroot-operator"
OPERATOR_ID=""
COMMONWEALTH_ID="The Pineroot Network"
DISK_DEV=""
UDP_PORT="49737"
SWARM_PORT="49738"
CHARTER_PUB=""
MIRROR_FEEDS=""
PEERS=""
REPO_URL="https://github.com/The-Pineroot-Network/digital-commonwealth.git"
DRY_RUN=0

usage() {
  cat <<EOF
Usage: $0 --host <ipv4> [options]

Convert a fresh x86_64 Debian or Ubuntu VPS to declarative NixOS running
commonwealth-operator over an OpenSSH ControlMaster connection.

Options:
  --host <ipv4>             Target VPS concrete IPv4 address (required)
  --hostname <name>         Target NixOS hostname (default: pineroot-operator)
  --operator-id <id>        Operator identifier (default: --hostname)
  --commonwealth-id <id>    Commonwealth identifier (default: The Pineroot Network)
  --disk <dev>              Target block device (default: auto-detect /dev/vda else /dev/sda)
  --udp-port <port>         HyperDHT bootstrap UDP port 1..65535 (default: 49737)
  --swarm-port <port>       Hyperswarm UDP port 1..65535 (default: 49738)
  --charter-pub <hex64>     Optional 64-char hex Ed25519 charter verifying key
  --mirror-feeds <csv>      Optional comma-separated 64-char hex feed keys
  --peers <csv>             Optional comma-separated numeric ip:port peer bootstraps
  --repo-url <url>          Git repository URL for flake input (default: https://github.com/The-Pineroot-Network/digital-commonwealth.git)
  --dry-run                 Validate flags and print planned stages without SSH connections
  -h, --help                Show this help text and exit
EOF
}

require_arg() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Missing value for option: $1" >&2
    usage >&2
    exit 2
  fi
}

is_valid_ipv4() {
  local ip="$1"
  if [[ ! "${ip}" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    return 1
  fi
  if [[ "${ip}" == "0.0.0.0" ]]; then
    return 1
  fi
  local IFS='.'
  local -a octets
  read -r -a octets <<< "${ip}"
  for octet in "${octets[@]}"; do
    if (( 10#${octet} < 0 || 10#${octet} > 255 )); then
      return 1
    fi
  done
  return 0
}

is_valid_port() {
  local port="$1"
  [[ "${port}" =~ ^[0-9]+$ ]] && (( 10#${port} >= 1 && 10#${port} <= 65535 ))
}

is_valid_hex64() {
  [[ "$1" =~ ^[0-9a-fA-F]{64}$ ]]
}

nix_escape() {
  local val="$1"
  val="${val//\\/\\\\}"
  val="${val//\"/\\\"}"
  val="${val//\$\{/\\\$\{}"
  printf '%s' "${val}"
}

csv_to_nix_list() {
  local csv="$1"
  if [[ -z "${csv}" ]]; then
    printf '[ ]'
    return 0
  fi
  local out="[ "
  local IFS=','
  local item
  for item in ${csv}; do
    item="${item//[[:space:]]/}"
    if [[ -n "${item}" ]]; then
      out+="\"$(nix_escape "${item}")\" "
    fi
  done
  out+="]"
  printf '%s' "${out}"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      require_arg "$@"
      HOST_IP="$2"
      shift 2
      ;;
    --hostname)
      require_arg "$@"
      HOSTNAME_VAL="$2"
      shift 2
      ;;
    --operator-id)
      require_arg "$@"
      OPERATOR_ID="$2"
      shift 2
      ;;
    --commonwealth-id)
      require_arg "$@"
      COMMONWEALTH_ID="$2"
      shift 2
      ;;
    --disk)
      require_arg "$@"
      DISK_DEV="$2"
      shift 2
      ;;
    --udp-port)
      require_arg "$@"
      UDP_PORT="$2"
      shift 2
      ;;
    --swarm-port)
      require_arg "$@"
      SWARM_PORT="$2"
      shift 2
      ;;
    --charter-pub)
      require_arg "$@"
      CHARTER_PUB="$2"
      shift 2
      ;;
    --mirror-feeds)
      require_arg "$@"
      MIRROR_FEEDS="$2"
      shift 2
      ;;
    --peers)
      require_arg "$@"
      PEERS="$2"
      shift 2
      ;;
    --repo-url)
      require_arg "$@"
      REPO_URL="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ -z "${HOST_IP}" ]] || ! is_valid_ipv4 "${HOST_IP}"; then
  echo "--host requires a concrete non-zero IPv4 address, got: ${HOST_IP:-<empty>}" >&2
  exit 2
fi

if [[ ! "${HOSTNAME_VAL}" =~ ^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$ ]]; then
  echo "--hostname must be a valid DNS host label, got: ${HOSTNAME_VAL}" >&2
  exit 2
fi

if [[ -z "${OPERATOR_ID}" ]]; then
  OPERATOR_ID="${HOSTNAME_VAL}"
fi

if [[ -n "${DISK_DEV}" && "${DISK_DEV}" != /dev/* ]]; then
  echo "--disk must be a device path under /dev/, got: ${DISK_DEV}" >&2
  exit 2
fi

if ! is_valid_port "${UDP_PORT}"; then
  echo "--udp-port must be an integer 1..65535, got: ${UDP_PORT}" >&2
  exit 2
fi

if ! is_valid_port "${SWARM_PORT}"; then
  echo "--swarm-port must be an integer 1..65535, got: ${SWARM_PORT}" >&2
  exit 2
fi

if (( 10#${UDP_PORT} == 10#${SWARM_PORT} )); then
  echo "--swarm-port (${SWARM_PORT}) must differ from --udp-port (${UDP_PORT})" >&2
  exit 2
fi

if [[ -n "${CHARTER_PUB}" ]]; then
  if ! is_valid_hex64 "${CHARTER_PUB}"; then
    echo "--charter-pub must be a 64-character hex string" >&2
    exit 2
  fi
  CHARTER_PUB="${CHARTER_PUB,,}"
fi

if [[ -n "${MIRROR_FEEDS}" ]]; then
  IFS=',' read -r -a _feed_items <<< "${MIRROR_FEEDS}"
  for _feed in "${_feed_items[@]}"; do
    _feed="${_feed//[[:space:]]/}"
    if [[ -n "${_feed}" ]] && ! is_valid_hex64 "${_feed}"; then
      echo "--mirror-feeds entries must be 64-character hex keys, got: ${_feed}" >&2
      exit 2
    fi
  done
fi

if [[ -n "${PEERS}" ]]; then
  IFS=',' read -r -a _peer_items <<< "${PEERS}"
  for _peer in "${_peer_items[@]}"; do
    _peer="${_peer//[[:space:]]/}"
    if [[ -z "${_peer}" ]]; then
      continue
    fi
    if [[ "${_peer}" != *:* ]]; then
      echo "--peers entries must be numeric ip:port endpoints, got: ${_peer}" >&2
      exit 2
    fi
    _peer_ip="${_peer%:*}"
    _peer_port="${_peer##*:}"
    if ! is_valid_ipv4 "${_peer_ip}" || ! is_valid_port "${_peer_port}"; then
      echo "--peers entries must be valid ipv4:port endpoints, got: ${_peer}" >&2
      exit 2
    fi
  done
fi

if [[ "${REPO_URL}" == git+* ]]; then
  FLAKE_INPUT_URL="${REPO_URL}"
else
  FLAKE_INPUT_URL="git+${REPO_URL}"
fi

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "[dry-run] Target host: root@${HOST_IP} (hostname=${HOSTNAME_VAL}, operatorId=${OPERATOR_ID})"
  echo "[dry-run] Commonwealth: ${COMMONWEALTH_ID}, UDP=${UDP_PORT}, Swarm=${SWARM_PORT}"
  echo "[dry-run] Disk target: ${DISK_DEV:-auto-detect (/dev/vda if present, else /dev/sda)}"
  echo "[dry-run] Stage 1: OpenSSH ControlMaster preflight on Debian/Ubuntu, verify x86_64 + >=2 GB RAM + /root/.ssh/authorized_keys, backup SSH host keys and authorized_keys"
  echo "[dry-run] Stage 2: Install kexec-tools and jq, fetch ${KEXEC_TARBALL_URL}, execute kexec/run"
  echo "[dry-run] Stage 3: Reconnect over SSH once NixOS kexec image boots in RAM"
  echo "[dry-run] Stage 4: Run disko GPT layout (EF02 + EF00 + ext4), restore SSH keys, write /mnt/etc/nixos/flake.nix from ${FLAKE_INPUT_URL} with qemu-guest.nix, VirtIO initrd modules, dhcpcd.wait=ipv4, ip_nonlocal_bind=1 and services.commonwealth-operator"
  echo "[dry-run] Stage 5: Run nixos-install --no-root-passwd --no-channel-copy inside remote tmux (/tmp/nixos-install.log)"
  echo "[dry-run] Stage 6: Reboot onto disk and verify cw contact-verify --bundle /var/lib/commonwealth/contact-bundle.json"
  exit 0
fi

if ! command -v ssh >/dev/null 2>&1; then
  echo "ssh client is required." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
CONTROL_PATH="${TMP_DIR}/ssh-mux.sock"
KNOWN_HOSTS="${TMP_DIR}/known_hosts"
SSH_BACKUP="${TMP_DIR}/ssh-backup.tar.gz"

SSH_OPTS=(
  -o BatchMode=yes
  -o ConnectTimeout=10
  -o StrictHostKeyChecking=accept-new
  -o "UserKnownHostsFile=${KNOWN_HOSTS}"
  -o "ControlPath=${CONTROL_PATH}"
  -o ControlMaster=auto
  -o ControlPersist=300
)

close_ssh_mux() {
  ssh -o "ControlPath=${CONTROL_PATH}" -O exit "root@${HOST_IP}" >/dev/null 2>&1 || true
}

cleanup() {
  close_ssh_mux
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

run_ssh() {
  ssh "${SSH_OPTS[@]}" "root@${HOST_IP}" "$@"
}

wait_for_ssh() {
  local expected_os="$1"
  local timeout_secs="$2"
  local deadline=$(( $(date +%s) + timeout_secs ))
  close_ssh_mux
  rm -f "${KNOWN_HOSTS}"
  while (( $(date +%s) < deadline )); do
    if run_ssh "grep -qi '${expected_os}' /etc/os-release" >/dev/null 2>&1; then
      return 0
    fi
    sleep 3
  done
  echo "Timed out waiting for SSH (${expected_os}) on ${HOST_IP}" >&2
  return 1
}

echo "[1/6] Preflight check and SSH key backup on root@${HOST_IP}..."
run_ssh bash -s <<'EOF'
set -euo pipefail
arch="$(uname -m)"
if [[ "${arch}" != "x86_64" ]]; then
  echo "Expected x86_64 host, got: ${arch}" >&2
  exit 1
fi
mem_kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
if (( mem_kb < 1800000 )); then
  echo "At least 2 GB RAM is required for NixOS kexec install (MemTotal=${mem_kb} kB)" >&2
  exit 1
fi
if [[ ! -s /root/.ssh/authorized_keys ]]; then
  echo "/root/.ssh/authorized_keys must exist and be non-empty" >&2
  exit 1
fi
EOF

if [[ -z "${DISK_DEV}" ]]; then
  DISK_DEV="$(run_ssh 'if [ -b /dev/vda ]; then echo /dev/vda; else echo /dev/sda; fi')"
fi
echo "Using target disk device: ${DISK_DEV}"

run_ssh "tar -C / -czf - root/.ssh/authorized_keys etc/ssh/ssh_host_*_key*" > "${SSH_BACKUP}"

echo "[2/6] Installing kexec-tools and jq, then loading NixOS kexec RAM image..."
run_ssh bash -s "${KEXEC_TARBALL_URL}" <<'EOF'
set -euo pipefail
kexec_url="$1"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq kexec-tools jq curl ca-certificates
mkdir -p /root/nixos-kexec
curl -fsSL "${kexec_url}" -o /root/nixos-kexec.tar.gz
tar -xzf /root/nixos-kexec.tar.gz -C /root/nixos-kexec
nohup sh -c 'sleep 1; exec /root/nixos-kexec/kexec/run' >/dev/null 2>&1 &
EOF

echo "[3/6] Waiting for NixOS kexec RAM environment on ${HOST_IP}..."
sleep 5
wait_for_ssh "nixos" 240

echo "[4/6] Running disko on ${DISK_DEV}, restoring SSH keys and writing /mnt/etc/nixos/flake.nix..."
DISKO_NIX="${TMP_DIR}/disko.nix"
cat > "${DISKO_NIX}" <<EOF
{ ... }:
{
  disko.devices = {
    disk = {
      main = {
        type = "disk";
        device = "$(nix_escape "${DISK_DEV}")";
        content = {
          type = "gpt";
          partitions = {
            boot = {
              size = "1M";
              type = "EF02";
            };
            esp = {
              size = "512M";
              type = "EF00";
              content = {
                type = "filesystem";
                format = "vfat";
                mountpoint = "/boot";
                mountOptions = [ "umask=0077" ];
              };
            };
            root = {
              size = "100%";
              content = {
                type = "filesystem";
                format = "ext4";
                mountpoint = "/";
              };
            };
          };
        };
      };
    };
  };
}
EOF

CHARTER_ATTR=""
if [[ -n "${CHARTER_PUB}" ]]; then
  CHARTER_ATTR="          charterPubHex = \"$(nix_escape "${CHARTER_PUB}")\";"
fi

MIRROR_ATTR=""
if [[ -n "${MIRROR_FEEDS}" ]]; then
  MIRROR_ATTR="          mirrorFeeds = $(csv_to_nix_list "${MIRROR_FEEDS}");"
fi

PEERS_ATTR=""
if [[ -n "${PEERS}" ]]; then
  PEERS_ATTR="          peerBootstraps = $(csv_to_nix_list "${PEERS}");"
fi

FLAKE_NIX="${TMP_DIR}/flake.nix"
cat > "${FLAKE_NIX}" <<EOF
{
  description = "Pineroot NixOS operator host configuration";

  inputs = {
    commonwealth.url = "$(nix_escape "${FLAKE_INPUT_URL}")";
    nixpkgs.follows = "commonwealth/nixpkgs";
    disko.follows = "commonwealth/disko";
  };

  outputs =
    {
      nixpkgs,
      disko,
      commonwealth,
      ...
    }:
    {
      nixosConfigurations."$(nix_escape "${HOSTNAME_VAL}")" = nixpkgs.lib.nixosSystem {
        system = "x86_64-linux";
        modules = [
          "\${nixpkgs}/nixos/modules/profiles/qemu-guest.nix"
          disko.nixosModules.disko
          ./disko.nix
          commonwealth.nixosModules.commonwealth-operator
          (
            { pkgs, ... }:
            {
              networking.hostName = "$(nix_escape "${HOSTNAME_VAL}")";
              boot.initrd.availableKernelModules = [
                "ata_piix"
                "uhci_hcd"
                "virtio_pci"
                "virtio_blk"
                "virtio_scsi"
                "virtio_net"
              ];
              boot.loader.grub = {
                enable = true;
                efiSupport = true;
                efiInstallAsRemovable = true;
              };
              networking.dhcpcd.wait = "ipv4";
              boot.kernel.sysctl."net.ipv4.ip_nonlocal_bind" = 1;
              nix.settings.experimental-features = [
                "nix-command"
                "flakes"
              ];
              services.openssh = {
                enable = true;
                settings = {
                  PasswordAuthentication = false;
                  PermitRootLogin = "prohibit-password";
                };
              };
              services.journald.settings.Journal.SystemMaxUse = "256M";
              zramSwap.enable = true;
              nix.gc = {
                automatic = true;
                dates = "weekly";
                options = "--delete-older-than 14d";
              };
              environment.systemPackages = with pkgs; [
                tmux
                git
                curl
                jq
                htop
                vim
              ];
              services.commonwealth-operator = {
                enable = true;
                operatorId = "$(nix_escape "${OPERATOR_ID}")";
                commonwealthId = "$(nix_escape "${COMMONWEALTH_ID}")";
                bindHost = "$(nix_escape "${HOST_IP}")";
                advertiseHost = "$(nix_escape "${HOST_IP}")";
                udpPort = ${UDP_PORT};
                swarmPort = ${SWARM_PORT};
${CHARTER_ATTR}
${MIRROR_ATTR}
${PEERS_ATTR}
              };
              system.stateVersion = "25.11";
            }
          )
        ];
      };
    };
}
EOF

run_ssh "mkdir -p /tmp/cw-nixos-cfg"
run_ssh "cat > /tmp/cw-nixos-cfg/disko.nix" < "${DISKO_NIX}"
run_ssh "cat > /tmp/cw-nixos-cfg/flake.nix" < "${FLAKE_NIX}"

run_ssh bash -s <<'EOF'
set -euo pipefail
nix --extra-experimental-features "nix-command flakes" \
  run github:nix-community/disko -- --mode disko /tmp/cw-nixos-cfg/disko.nix
mkdir -p /mnt/etc/nixos /mnt/root/.ssh /mnt/etc/ssh
cp /tmp/cw-nixos-cfg/disko.nix /mnt/etc/nixos/disko.nix
cp /tmp/cw-nixos-cfg/flake.nix /mnt/etc/nixos/flake.nix
EOF

run_ssh "tar -C /mnt -xzpf -" < "${SSH_BACKUP}"
run_ssh bash -s <<'EOF'
set -euo pipefail
chmod 0700 /mnt/root/.ssh
chmod 0600 /mnt/root/.ssh/authorized_keys
chown -R root:root /mnt/root/.ssh
EOF

echo "[5/6] Running nixos-install inside remote tmux (/tmp/nixos-install.log)..."
run_ssh bash -s "${HOSTNAME_VAL}" <<'EOF'
set -euo pipefail
host_attr="$1"
rm -f /tmp/nixos-install.rc /tmp/nixos-install.log
if command -v tmux >/dev/null 2>&1; then
  tmux_bin="$(command -v tmux)"
else
  tmux_bin="$(nix --extra-experimental-features "nix-command flakes" build --no-link --print-out-paths github:NixOS/nixpkgs/nixos-25.11#tmux)/bin/tmux"
fi

"${tmux_bin}" new-session -d -s nixos-install \
  "nixos-install --no-root-passwd --no-channel-copy --flake '/mnt/etc/nixos#${host_attr}' 2>&1 | tee /tmp/nixos-install.log; echo \${PIPESTATUS[0]} > /tmp/nixos-install.rc"

while [[ ! -f /tmp/nixos-install.rc ]]; do
  sleep 10
  tail -n 5 /tmp/nixos-install.log 2>/dev/null || true
done

rc="$(tr -d '[:space:]' < /tmp/nixos-install.rc)"
if [[ "${rc}" != "0" ]]; then
  echo "nixos-install failed with exit code ${rc}. Tail of /tmp/nixos-install.log:" >&2
  tail -n 40 /tmp/nixos-install.log >&2 || true
  exit "${rc}"
fi
EOF

echo "[6/6] Rebooting onto disk and verifying commonwealth-operator..."
run_ssh "nohup sh -c 'sleep 1; exec systemctl reboot' >/dev/null 2>&1 &" || true
sleep 5
wait_for_ssh "nixos" 240

run_ssh bash -s <<'EOF'
set -euo pipefail
for _ in $(seq 1 30); do
  if systemctl is-active --quiet commonwealth-operator.service && [[ -f /var/lib/commonwealth/contact-bundle.json ]]; then
    break
  fi
  sleep 2
done
systemctl is-active --quiet commonwealth-operator.service
cw contact-verify --bundle /var/lib/commonwealth/contact-bundle.json
EOF

echo "NixOS installation and commonwealth-operator verification succeeded on ${HOST_IP}."

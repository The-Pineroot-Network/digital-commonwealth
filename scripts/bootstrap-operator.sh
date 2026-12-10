#!/usr/bin/env bash
set -euo pipefail

# Installs and starts the Digital Commonwealth raw-UDP operator daemon under systemd
# on Debian, Ubuntu or Raspberry Pi OS without requiring a container runtime.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

INSTALL_DIR="${CW_INSTALL_DIR:-/opt/digital-commonwealth}"
ENV_FILE="${CW_ENV_FILE:-/etc/commonwealth/operator.env}"
DATA_DIR="${CW_DATA_DIR:-/var/lib/commonwealth}"
SERVICE_DEST="/etc/systemd/system/commonwealth-operator.service"
MODULES_DEST="/etc/modules-load.d/90-commonwealth-modules.conf"
SYSCTL_DEST="/etc/sysctl.d/90-commonwealth-udp.conf"
SKIP_SYSCTL="${CW_SKIP_SYSCTL:-0}"
OPERATOR_USER="${CW_SERVICE_USER:-commonwealth}"

DRY_RUN=0

usage() {
  cat <<EOF
Usage: $0 [--dry-run] [--help]

Options:
  --dry-run   Validate source files and print planned installation steps without modifying the host
  -h, --help  Show this help text and exit
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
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

REQUIRED_FILES=(
  "${REPO_ROOT}/commonwealth/cli/operator_daemon.js"
  "${REPO_ROOT}/commonwealth/package.json"
  "${REPO_ROOT}/commonwealth/package-lock.json"
  "${REPO_ROOT}/deploy/systemd/commonwealth-operator.service"
  "${REPO_ROOT}/deploy/sysctl/90-commonwealth-modules.conf"
  "${REPO_ROOT}/deploy/sysctl/90-commonwealth-udp.conf"
)

for req in "${REQUIRED_FILES[@]}"; do
  if [[ ! -f "${req}" ]]; then
    echo "Missing required file: ${req}" >&2
    exit 1
  fi
done

detect_primary_ipv4() {
  if command -v ip >/dev/null 2>&1; then
    local detected
    detected="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}' || true)"
    if [[ -n "${detected}" ]]; then
      printf '%s\n' "${detected}"
      return 0
    fi
  fi
  printf '127.0.0.1\n'
}

BIND_HOST="${CW_BIND_HOST:-$(detect_primary_ipv4)}"
ADVERTISE_HOST="${CW_ADVERTISE_HOST:-${BIND_HOST}}"
OPERATOR_ID="${CW_OPERATOR_ID:-$(hostname -s 2>/dev/null || echo operator-node)}"
COMMONWEALTH_ID="${CW_COMMONWEALTH_ID:-digital-commonwealth}"
UDP_PORT="${CW_UDP_PORT:-49737}"
SWARM_PORT="${CW_SWARM_PORT:-49738}"
PEER_BOOTSTRAPS="${CW_PEER_BOOTSTRAPS:-}"
OUTBOUND_ONLY="${CW_OUTBOUND_ONLY:-}"
CHARTER_PUB_HEX="${CW_CHARTER_PUB_HEX:-}"
MIRROR_FEEDS="${CW_MIRROR_FEEDS:-}"

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "[dry-run] Verified required source files in ${REPO_ROOT}"
  echo "[dry-run] Would ensure system user '${OPERATOR_USER}' and data directory '${DATA_DIR}' (0700)"
  echo "[dry-run] Would sync repository payload to '${INSTALL_DIR}' and install production dependencies with npm ci --ignore-scripts --omit=dev"
  echo "[dry-run] Would write '${ENV_FILE}' (0600) if absent with CW_BIND_HOST=${BIND_HOST}, CW_UDP_PORT=${UDP_PORT}, CW_SWARM_PORT=${SWARM_PORT}"
  if [[ "${SKIP_SYSCTL}" == "1" ]]; then
    echo "[dry-run] Skipping '${MODULES_DEST}' and '${SYSCTL_DEST}' installation because CW_SKIP_SYSCTL=1"
  else
    echo "[dry-run] Would install '${MODULES_DEST}' (tcp_bbr) and '${SYSCTL_DEST}' (0644) and apply UDP + TCP BBR sysctls via sysctl -p"
  fi
  echo "[dry-run] Would install '${SERVICE_DEST}' and run systemctl enable --now commonwealth-operator.service"
  exit 0
fi

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run as root (or pass --dry-run to inspect planned actions)." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 26.x is required before running bootstrap-operator.sh." >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [[ "${NODE_MAJOR}" -lt 26 ]]; then
  echo "Node.js 26 or newer is required; found $(node --version)." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is required to install locked commonwealth dependencies." >&2
  exit 1
fi

if ! id -u "${OPERATOR_USER}" >/dev/null 2>&1; then
  useradd --system --home-dir "${DATA_DIR}" --shell /usr/sbin/nologin "${OPERATOR_USER}"
fi

mkdir -p "${DATA_DIR}"
chown "${OPERATOR_USER}:${OPERATOR_USER}" "${DATA_DIR}"
chmod 0700 "${DATA_DIR}"

mkdir -p "${INSTALL_DIR}/commonwealth" "${INSTALL_DIR}/deploy/systemd" "${INSTALL_DIR}/deploy/sysctl"
if [[ "${REPO_ROOT}" != "${INSTALL_DIR}" ]]; then
  rm -rf "${INSTALL_DIR}/commonwealth/packages" "${INSTALL_DIR}/commonwealth/cli" \
    "${INSTALL_DIR}/commonwealth/client" "${INSTALL_DIR}/commonwealth/services" "${INSTALL_DIR}/commonwealth/bridges"
  cp -a "${REPO_ROOT}/commonwealth/package.json" "${REPO_ROOT}/commonwealth/package-lock.json" "${INSTALL_DIR}/commonwealth/"
  cp -a "${REPO_ROOT}/commonwealth/packages" "${REPO_ROOT}/commonwealth/cli" \
    "${REPO_ROOT}/commonwealth/client" "${REPO_ROOT}/commonwealth/services" "${REPO_ROOT}/commonwealth/bridges" "${INSTALL_DIR}/commonwealth/"
  cp -a "${REPO_ROOT}/deploy/systemd/commonwealth-operator.service" "${INSTALL_DIR}/deploy/systemd/"
  cp -a "${REPO_ROOT}/deploy/sysctl/90-commonwealth-modules.conf" "${INSTALL_DIR}/deploy/sysctl/"
  cp -a "${REPO_ROOT}/deploy/sysctl/90-commonwealth-udp.conf" "${INSTALL_DIR}/deploy/sysctl/"
fi

(cd "${INSTALL_DIR}/commonwealth" && npm ci --ignore-scripts --no-audit --no-fund --omit=dev)

mkdir -p "$(dirname "${ENV_FILE}")"
if [[ ! -f "${ENV_FILE}" ]]; then
  cat > "${ENV_FILE}" <<EOF
CW_OPERATOR_ID=${OPERATOR_ID}
CW_COMMONWEALTH_ID=${COMMONWEALTH_ID}
CW_BIND_HOST=${BIND_HOST}
CW_ADVERTISE_HOST=${ADVERTISE_HOST}
CW_UDP_PORT=${UDP_PORT}
CW_SWARM_PORT=${SWARM_PORT}
CW_PEER_BOOTSTRAPS=${PEER_BOOTSTRAPS}
CW_DATA_DIR=${DATA_DIR}
EOF
  if [[ -n "${OUTBOUND_ONLY}" ]]; then
    printf 'CW_OUTBOUND_ONLY=%s\n' "${OUTBOUND_ONLY}" >> "${ENV_FILE}"
  fi
  if [[ -n "${CHARTER_PUB_HEX}" ]]; then
    printf 'CW_CHARTER_PUB_HEX=%s\n' "${CHARTER_PUB_HEX}" >> "${ENV_FILE}"
  fi
  if [[ -n "${MIRROR_FEEDS}" ]]; then
    printf 'CW_MIRROR_FEEDS=%s\n' "${MIRROR_FEEDS}" >> "${ENV_FILE}"
  fi
  chmod 0600 "${ENV_FILE}"
fi

if [[ "${SKIP_SYSCTL}" != "1" ]]; then
  mkdir -p "$(dirname "${MODULES_DEST}")" "$(dirname "${SYSCTL_DEST}")"
  install -m 0644 "${INSTALL_DIR}/deploy/sysctl/90-commonwealth-modules.conf" "${MODULES_DEST}"
  if command -v modprobe >/dev/null 2>&1; then
    modprobe tcp_bbr >/dev/null 2>&1 || true
  fi
  install -m 0644 "${INSTALL_DIR}/deploy/sysctl/90-commonwealth-udp.conf" "${SYSCTL_DEST}"
  sysctl -p "${SYSCTL_DEST}" >/dev/null 2>&1 || true
fi

install -m 0644 "${INSTALL_DIR}/deploy/systemd/commonwealth-operator.service" "${SERVICE_DEST}"
systemctl daemon-reload
systemctl enable --now commonwealth-operator.service

#!/usr/bin/env node
/**
 * GiftMatch VPS Tunnel & DB Security Admin CLI (CHỈ DÀNH CHO CHỦ VPS / TRƯỞNG NHÓM).
 *
 * Cách siêu gọn — KHÔNG chia sẻ mật khẩu VPS (`vantu`) hay mật khẩu superuser `postgres` cho nhóm,
 * và KHÔNG bắt từng thành viên phải tạo/gửi SSH Key:
 *   1. Tạo user Linux phụ `gmtunnel` đặt 1 mật khẩu dùng chung riêng của nhóm (khác hoàn toàn pass `vantu`),
 *      khóa cứng OpenSSH: chỉ cho phép chuyển tiếp đúng 9 cổng GiftMatch, KHÔNG mở được shell Linux, KHÔNG sudo.
 *   2. Tạo user PostgreSQL riêng `gm_dev` (NOSUPERUSER, không DROP/TRUNCATE), chỉ cấp quyền
 *      SELECT/INSERT/UPDATE/DELETE trên cả 5 DB (`user_db`, `catalog_db`, `matching_db`, `reminder_db`, `billing_db`).
 *   3. In sẵn Mật khẩu Tunnel nhóm + Đoạn `.env` chung để copy gửi thẳng vào nhóm kín!
 *
 * Lệnh sử dụng:
 *   npm run tunnel:admin:setup                           # Cài đặt 1 lần duy nhất (tự sinh mật khẩu nhóm)
 *   npm run tunnel:admin:setup -- --pass "GiftMatch2026!" # Hoặc tự chọn mật khẩu Tunnel dễ nhớ cho nhóm
 *   npm run tunnel:admin:team-env                        # In lại Mật khẩu Tunnel nhóm + đoạn .env chung
 *   npm run tunnel:admin:disable                         # Khóa sạch tài khoản gmtunnel sau khi bảo vệ môn xong
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const BACKEND_ROOT = resolve(__dirname, '..');

const PERMITTED_PORTS = [5432, 8085, 3001, 3002, 3003, 3004, 3005, 5672, 15672];
const PERMIT_OPEN_SSHD = PERMITTED_PORTS.map((p) => `127.0.0.1:${p}`).join(' ');

function parseEnvValue(rawVal) {
  const trimmed = rawVal.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  const commentIdx = trimmed.indexOf(' #');
  return commentIdx >= 0 ? trimmed.slice(0, commentIdx).trim() : trimmed;
}

function loadDotEnv() {
  const envPath = resolve(BACKEND_ROOT, '.env');
  if (!existsSync(envPath)) return;
  const preExistingKeys = new Set(Object.keys(process.env));
  const content = readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const eqIndex = line.indexOf('=');
    const key = line.slice(0, eqIndex).trim();
    const val = parseEnvValue(line.slice(eqIndex + 1));
    if (key && !preExistingKeys.has(key)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function getAdminSshConfig() {
  return {
    host: process.env.SSH_TUNNEL_HOST?.trim() || '103.72.97.84',
    port: process.env.SSH_TUNNEL_PORT?.trim() || '24700',
    adminUser: process.env.SSH_ADMIN_USER?.trim() || 'vantu',
  };
}

function validateCustomPass(rawPass) {
  const pass = String(rawPass ?? '').trim();
  if (pass.length < 8) {
    throw new Error('Mật khẩu Tunnel nhóm phải có ít nhất 8 ký tự.');
  }
  if (/[\r\n'":\s\\$]/.test(pass)) {
    throw new Error(
      'Mật khẩu Tunnel nhóm không được chứa khoảng trắng, dấu nháy, dấu :, $ hoặc xuống dòng.',
    );
  }
  return pass;
}

function runRemoteScriptInteractive(scriptText, label, dryRun = false) {
  const { host, port, adminUser } = getAdminSshConfig();
  const payloadB64 = Buffer.from(scriptText, 'utf8').toString('base64');
  // Ghi ra /tmp rồi chạy trực tiếp để giữ nguyên stdin gắn với TTY cho lời nhắc mật khẩu sudo
  const remoteCmd = `echo ${payloadB64} | base64 -d > /tmp/gm_adm_$$.sh && sh /tmp/gm_adm_$$.sh; rc=$?; rm -f /tmp/gm_adm_$$.sh; exit $rc`;

  console.log('====================================================================');
  console.log(`GiftMatch VPS Tunnel Security Admin — ${label}`);
  console.log(`Admin SSH: ssh -p ${port} ${adminUser}@${host} (giftmatch.io.vn)`);
  console.log('====================================================================');

  if (dryRun) {
    console.log(
      `[DRY-RUN] ssh -t -p ${port} -o ConnectTimeout=10 ${adminUser}@${host} "echo <base64:${payloadB64.length}B> | base64 -d > /tmp/gm_adm_$$.sh && sh ..."\n`,
    );
    return Promise.resolve();
  }

  console.log(
    'Đang kết nối VPS bằng tài khoản Admin... (Nhập mật khẩu SSH / sudo của bạn nếu được hỏi)\n',
  );

  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(
      'ssh',
      ['-t', '-p', port, '-o', 'ConnectTimeout=10', `${adminUser}@${host}`, remoteCmd],
      { stdio: 'inherit' },
    );
    child.on('error', (err) =>
      rejectRun(new Error(`Không thể chạy lệnh ssh: ${err.message}`)),
    );
    child.on('exit', (code) => {
      if (code !== 0) {
        rejectRun(
          new Error(`Tác vụ quản trị VPS kết thúc với mã lỗi ${code ?? 1}.`),
        );
        return;
      }
      resolveRun();
    });
  });
}

function buildSetupScript({ customPass, rotate, sshHost, sshPort }) {
  const customPassB64 = customPass
    ? Buffer.from(customPass, 'utf8').toString('base64')
    : '';

  return [
    '#!/bin/sh',
    'set -eu',
    'APP_DIR="/var/www/gift_match/gift-match-back-end"',
    'ENV_FILE="$APP_DIR/.env"',
    'if [ ! -f "$ENV_FILE" ]; then',
    '  echo "[LỖI] Không tìm thấy $ENV_FILE trên VPS." >&2',
    '  exit 1',
    'fi',
    '',
    'echo "==> [1/3] Tạo user phụ gmtunnel (chỉ chuyển cổng, khóa shell & sudo)..."',
    'if ! id -u gmtunnel >/dev/null 2>&1; then',
    '  sudo useradd -m -s /usr/sbin/nologin gmtunnel',
    'else',
    '  sudo usermod -s /usr/sbin/nologin gmtunnel',
    'fi',
    '',
    'TUNNEL_PASS_FILE="$APP_DIR/.gmtunnel_pass"',
    customPassB64
      ? `TUNNEL_PASS=$(echo "${customPassB64}" | base64 -d)`
      : rotate
        ? 'TUNNEL_PASS="GM-Team-$(LC_ALL=C tr -dc \'A-Za-z0-9\' </dev/urandom | head -c 10 || true)"'
        : [
            'if sudo test -f "$TUNNEL_PASS_FILE"; then',
            '  TUNNEL_PASS=$(sudo cat "$TUNNEL_PASS_FILE" | tr -d "\\r\\n")',
            'else',
            '  TUNNEL_PASS="GM-Team-$(LC_ALL=C tr -dc \'A-Za-z0-9\' </dev/urandom | head -c 10 || true)"',
            'fi',
          ].join('\n'),
    'printf "%s\\n" "$TUNNEL_PASS" | sudo tee "$TUNNEL_PASS_FILE" >/dev/null',
    'sudo chmod 600 "$TUNNEL_PASS_FILE"',
    'printf "gmtunnel:%s\\n" "$TUNNEL_PASS" | sudo chpasswd',
    '',
    'echo "==> [2/3] Khóa cứng OpenSSH cho riêng user gmtunnel (tự kiểm tra sshd -t trước khi áp dụng)..."',
    'BACKUP_DIR="/tmp/gm_sshd_backup_$$"',
    'mkdir -p "$BACKUP_DIR"',
    'sudo cp /etc/ssh/sshd_config "$BACKUP_DIR/sshd_config"',
    'sudo rm -f /etc/ssh/sshd_config.d/99-giftmatch-tunnel.conf',
    'ALLOW_FILE=""',
    'for f in /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf; do',
    '  [ -f "$f" ] || continue',
    '  if sudo grep -Eq "^[[:space:]]*AllowUsers[[:space:]]+" "$f"; then',
    '    ALLOW_FILE="$f"',
    '    if ! sudo grep -Eq "^[[:space:]]*AllowUsers[[:space:]].*\\bgmtunnel\\b" "$f"; then',
    '      sudo cp "$f" "$BACKUP_DIR/$(basename "$f").allowbak"',
    '      sudo sed -i -E "/^[[:space:]]*AllowUsers[[:space:]]+/ s/$/ gmtunnel/" "$f"',
    '      echo "  + Đã thêm gmtunnel vào AllowUsers trong $f"',
    '    fi',
    '  fi',
    'done',
    '',
    'CONF_BLOCK=$(cat <<\'EOF_SSHD\'',
    '# BEGIN GIFTMATCH TUNNEL',
    'Match User gmtunnel',
    '    PasswordAuthentication yes',
    '    PubkeyAuthentication yes',
    '    AllowTcpForwarding local',
    `    PermitOpen ${PERMIT_OPEN_SSHD}`,
    '    PermitTTY no',
    '    X11Forwarding no',
    '    AllowAgentForwarding no',
    '    PermitTunnel no',
    '    ForceCommand /usr/sbin/nologin',
    '# END GIFTMATCH TUNNEL',
    'EOF_SSHD',
    ')',
    '',
    'sudo sed -i "/^# BEGIN GIFTMATCH TUNNEL$/,/^# END GIFTMATCH TUNNEL$/d" /etc/ssh/sshd_config',
    'printf "\\n%s\\n" "$CONF_BLOCK" | sudo tee -a /etc/ssh/sshd_config >/dev/null',
    '',
    'if ! sudo sshd -t; then',
    '  echo "[LỖI] sshd -t không hợp lệ — đang hoàn tác về cấu hình SSH ban đầu!" >&2',
    '  sudo cp "$BACKUP_DIR/sshd_config" /etc/ssh/sshd_config',
    '  if [ -n "$ALLOW_FILE" ] && [ -f "$BACKUP_DIR/$(basename "$ALLOW_FILE").allowbak" ]; then',
    '    sudo cp "$BACKUP_DIR/$(basename "$ALLOW_FILE").allowbak" "$ALLOW_FILE"',
    '  fi',
    '  rm -rf "$BACKUP_DIR"',
    '  exit 1',
    'fi',
    'rm -rf "$BACKUP_DIR"',
    'if command -v systemctl >/dev/null 2>&1; then',
    '  sudo systemctl reload ssh 2>/dev/null || sudo systemctl reload sshd',
    'else',
    '  sudo service ssh reload 2>/dev/null || sudo service sshd reload',
    'fi',
    'echo "  ✓ Đã khóa cứng OpenSSH cho user gmtunnel (chỉ nối cổng, cấm mở shell)."',
    '',
    'echo "==> [3/3] Tạo tài khoản PostgreSQL giới hạn quyền gm_dev trên cả 5 DB..."',
    'set -a',
    '. "$ENV_FILE"',
    'set +a',
    'PG_ADMIN_USER="${DATABASE_USERNAME:-postgres}"',
    'PG_ADMIN_PASS="${DATABASE_PASSWORD:-secret}"',
    'GM_PASS_FILE="$APP_DIR/.gm_dev_pass"',
    'if sudo test -f "$GM_PASS_FILE"; then',
    '  GM_DEV_PASS=$(sudo cat "$GM_PASS_FILE" | tr -d "\\r\\n")',
    'else',
    "  GM_DEV_PASS=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 28 || true)",
    '  printf "%s\\n" "$GM_DEV_PASS" | sudo tee "$GM_PASS_FILE" >/dev/null',
    '  sudo chmod 600 "$GM_PASS_FILE"',
    'fi',
    '',
    'DOCKER_BIN="docker"',
    'if ! docker ps >/dev/null 2>&1; then',
    '  DOCKER_BIN="sudo docker"',
    'fi',
    '',
    '$DOCKER_BIN exec -i -e PGPASSWORD="$PG_ADMIN_PASS" giftmatch-postgres psql -v ON_ERROR_STOP=1 -U "$PG_ADMIN_USER" -d postgres <<EOF_ROLE',
    'DO \\$\\$',
    'BEGIN',
    "  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gm_dev') THEN",
    "    CREATE ROLE gm_dev LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '$GM_DEV_PASS';",
    '  ELSE',
    "    ALTER ROLE gm_dev WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '$GM_DEV_PASS';",
    '  END IF;',
    'END \\$\\$;',
    'EOF_ROLE',
    '',
    'for db in user_db catalog_db matching_db reminder_db billing_db; do',
    '  $DOCKER_BIN exec -i -e PGPASSWORD="$PG_ADMIN_PASS" giftmatch-postgres psql -v ON_ERROR_STOP=1 -U "$PG_ADMIN_USER" -d "$db" <<EOF_GRANT',
    'GRANT CONNECT ON DATABASE "$db" TO gm_dev;',
    'GRANT USAGE ON SCHEMA public TO gm_dev;',
    'REVOKE CREATE ON SCHEMA public FROM gm_dev;',
    'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gm_dev;',
    'GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO gm_dev;',
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gm_dev;',
    'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO gm_dev;',
    'EOF_GRANT',
    'done',
    '',
    'TEAM_ENV_FILE="$APP_DIR/.env.team"',
    'sudo tee "$TEAM_ENV_FILE" >/dev/null <<EOF_TEAM_ENV',
    '# === GIFTMATCH TEAM SHARED DB ENV (KHONG CHUA PASS VPS HAY SUPERUSER POSTGRES) ===',
    `SSH_TUNNEL_HOST=${sshHost}`,
    `SSH_TUNNEL_PORT=${sshPort}`,
    'SSH_TUNNEL_USER=gmtunnel',
    'DATABASE_HOST=localhost',
    'DATABASE_PORT=5432',
    'DATABASE_USERNAME=gm_dev',
    'DATABASE_PASSWORD=$GM_DEV_PASS',
    'AUTH_JWT_SECRET=${AUTH_JWT_SECRET:-}',
    'AUTH_REFRESH_SECRET=${AUTH_REFRESH_SECRET:-}',
    'INTERNAL_SERVICE_TOKEN=${INTERNAL_SERVICE_TOKEN:-}',
    'BILLING_INTERNAL_SERVICE_TOKENS=${BILLING_INTERNAL_SERVICE_TOKENS:-}',
    'BILLING_BANK_ACCOUNT_ENCRYPTION_KEY=${BILLING_BANK_ACCOUNT_ENCRYPTION_KEY:-}',
    'BILLING_VOUCHER_ENCRYPTION_KEY=${BILLING_VOUCHER_ENCRYPTION_KEY:-}',
    'EOF_TEAM_ENV',
    'sudo chmod 600 "$TEAM_ENV_FILE"',
    '',
    'echo ""',
    'echo "===================================================================="',
    'echo "✅ THIẾT LẬP THÀNH CÔNG TRÊN VPS! (KHÔNG CẦN DÙNG SSH KEY)"',
    'echo "--------------------------------------------------------------------"',
    'echo "1️⃣  MẬT KHẨU TUNNEL NHÓM (user gmtunnel — KHÔNG PHẢI pass vantu):"',
    'echo "    $TUNNEL_PASS"',
    'echo "--------------------------------------------------------------------"',
    'echo "2️⃣  ĐOẠN .ENV CHUNG GỬI VÀO NHÓM KÍN CHO 4 THÀNH VIÊN:"',
    'echo "--------------------------------------------------------------------"',
    'sudo cat "$TEAM_ENV_FILE"',
    'echo "===================================================================="',
    '',
  ].join('\n');
}

function buildTeamEnvScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    'APP_DIR="/var/www/gift_match/gift-match-back-end"',
    'if ! sudo test -f "$APP_DIR/.env.team"; then',
    '  echo "[LỖI] Chưa chạy thiết lập. Hãy chạy trước: npm run tunnel:admin:setup" >&2',
    '  exit 1',
    'fi',
    'echo "===================================================================="',
    'if sudo test -f "$APP_DIR/.gmtunnel_pass"; then',
    '  echo "1️⃣  MẬT KHẨU TUNNEL NHÓM (user gmtunnel): $(sudo cat "$APP_DIR/.gmtunnel_pass")"',
    '  echo "--------------------------------------------------------------------"',
    'fi',
    'echo "2️⃣  ĐOẠN .ENV AN TOÀN GỬI CHO CÁC THÀNH VIÊN:"',
    'echo "--------------------------------------------------------------------"',
    'sudo cat "$APP_DIR/.env.team"',
    'echo "===================================================================="',
    '',
  ].join('\n');
}

function buildDisableScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    'if id -u gmtunnel >/dev/null 2>&1; then',
    "  sudo usermod -p '*' gmtunnel",
    '  sudo pkill -u gmtunnel 2>/dev/null || true',
    '  echo "✅ Đã khóa hoàn toàn tài khoản gmtunnel và ngắt toàn bộ phiên tunnel đang mở."',
    '  echo "   (Khi nào muốn mở lại cho nhóm, chỉ cần chạy lại: npm run tunnel:admin:setup)"',
    'else',
    '  echo "Tài khoản gmtunnel chưa tồn tại trên VPS."',
    'fi',
    '',
  ].join('\n');
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const dryRun = rawArgs.includes('--dry-run');
  const rotate = rawArgs.includes('--rotate');
  let customPass = null;
  const positional = [];

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === '--dry-run' || arg === '--rotate') continue;
    if (arg === '--pass') {
      customPass = validateCustomPass(rawArgs[i + 1]);
      i++;
      continue;
    }
    if (arg.startsWith('--pass=')) {
      customPass = validateCustomPass(arg.slice('--pass='.length));
      continue;
    }
    positional.push(arg);
  }

  const subcommand = (positional[0] ?? 'help').toLowerCase();
  const { host, port } = getAdminSshConfig();

  if (subcommand === 'setup') {
    const script = buildSetupScript({
      customPass,
      rotate,
      sshHost: host,
      sshPort: port,
    });
    await runRemoteScriptInteractive(
      script,
      'Thiết lập gmtunnel (mật khẩu riêng) + gm_dev',
      dryRun,
    );
    return;
  }

  if (subcommand === 'team-env') {
    await runRemoteScriptInteractive(
      buildTeamEnvScript(),
      'Xem lại Mật khẩu Tunnel nhóm & đoạn .env an toàn',
      dryRun,
    );
    return;
  }

  if (subcommand === 'disable') {
    await runRemoteScriptInteractive(
      buildDisableScript(),
      'Khóa tài khoản gmtunnel & ngắt phiên tunnel nhóm',
      dryRun,
    );
    return;
  }

  console.log('GiftMatch VPS Tunnel Admin CLI (dành cho chủ VPS):');
  console.log('  npm run tunnel:admin:setup');
  console.log('  npm run tunnel:admin:setup -- --pass "GiftMatch2026!"');
  console.log('  npm run tunnel:admin:team-env');
  console.log('  npm run tunnel:admin:disable');
}

main().catch((err) => {
  console.error('\n[LỖI TUNNEL ADMIN]:', err instanceof Error ? err.message : err);
  process.exit(1);
});

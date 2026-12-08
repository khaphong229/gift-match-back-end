#!/usr/bin/env node
/**
 * GiftMatch VPS Tunnel & DB Security Admin CLI (CHỈ DÀNH CHO CHỦ VPS / TRƯỞNG NHÓM).
 *
 * Triển khai Cách 1 — KHÔNG chia sẻ mật khẩu VPS (`vantu`) hay mật khẩu superuser `postgres` cho nhóm:
 *   1. Tạo user Linux riêng `gmtunnel`: khóa mật khẩu (`*`), khóa shell (`/usr/sbin/nologin`),
 *      khóa cứng OpenSSH chỉ cho phép `port-forwarding` tới đúng 9 cổng nội bộ của GiftMatch.
 *   2. Tạo user PostgreSQL riêng `gm_dev` (NOSUPERUSER, không DROP/TRUNCATE), chỉ cấp quyền
 *      SELECT/INSERT/UPDATE/DELETE trên cả 5 DB (`user_db`, `catalog_db`, `matching_db`, `reminder_db`, `billing_db`).
 *   3. Quản lý SSH Public Key của từng thành viên (`add-key`, `list-keys`, `remove-key`) — thu hồi quyền trong 2 giây.
 *
 * Lệnh sử dụng:
 *   npm run tunnel:admin:setup
 *   npm run tunnel:admin:add-key -- "ssh-ed25519 AAAA... ten-thanh-vien"
 *   npm run tunnel:admin:list-keys
 *   npm run tunnel:admin:remove-key -- ten-thanh-vien
 *   npm run tunnel:admin:team-env
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const BACKEND_ROOT = resolve(__dirname, '..');

const PERMITTED_PORTS = [5432, 8085, 3001, 3002, 3003, 3004, 3005, 5672, 15672];
const KEY_RESTRICT_PREFIX = [
  'restrict',
  'port-forwarding',
  ...PERMITTED_PORTS.map((p) => `permitopen="127.0.0.1:${p}"`),
].join(',');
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

function validateAndNormalizePubKey(rawInput, fallbackLabel = 'member') {
  const cleaned = String(rawInput ?? '')
    .trim()
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ');
  const parts = cleaned.split(' ');
  const allowedTypes = new Set([
    'ssh-ed25519',
    'ssh-rsa',
    'ecdsa-sha2-nistp256',
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
  ]);
  if (parts.length < 2 || !allowedTypes.has(parts[0])) {
    throw new Error(
      'SSH Public Key không hợp lệ. Key phải bắt đầu bằng "ssh-ed25519 ", "ssh-rsa " hoặc "ecdsa-sha2-..." (copy từ lệnh npm run tunnel:keygen).',
    );
  }
  const keyType = parts[0];
  const keyBody = parts[1];
  if (!/^[A-Za-z0-9+/=]{20,}$/.test(keyBody)) {
    throw new Error('Nội dung mã hóa base64 của SSH Public Key không hợp lệ.');
  }
  const rawComment = parts.slice(2).join('_') || fallbackLabel;
  const safeComment =
    rawComment.replace(/[^A-Za-z0-9._@-]/g, '_').slice(0, 64) || fallbackLabel;

  return {
    keyType,
    keyBody,
    comment: safeComment,
    authorizedLine: `${KEY_RESTRICT_PREFIX} ${keyType} ${keyBody} ${safeComment}`,
  };
}

function ensureLocalOwnerPublicKey(dryRun) {
  const sshDir = join(homedir(), '.ssh');
  const edPub = join(sshDir, 'id_ed25519.pub');
  const rsaPub = join(sshDir, 'id_rsa.pub');

  if (existsSync(edPub)) {
    return validateAndNormalizePubKey(readFileSync(edPub, 'utf8'), 'owner-admin');
  }
  if (existsSync(rsaPub)) {
    return validateAndNormalizePubKey(readFileSync(rsaPub, 'utf8'), 'owner-admin');
  }

  if (dryRun) {
    return null;
  }

  console.log('==> Chưa có SSH Key trên máy bạn — đang tạo tự động ~/.ssh/id_ed25519...');
  mkdirSync(sshDir, { recursive: true });
  const keyPath = join(sshDir, 'id_ed25519');
  const res = spawnSync(
    'ssh-keygen',
    ['-t', 'ed25519', '-N', '', '-C', 'giftmatch-owner', '-f', keyPath],
    { stdio: 'inherit' },
  );
  if (res.status !== 0 || !existsSync(edPub)) {
    console.warn(
      '[CẢNH BÁO] Không thể tự tạo ~/.ssh/id_ed25519. Bạn vẫn có thể thêm key sau bằng npm run tunnel:admin:add-key.',
    );
    return null;
  }
  return validateAndNormalizePubKey(readFileSync(edPub, 'utf8'), 'owner-admin');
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

function buildSetupScript(ownerKey, sshHost, sshPort) {
  const ownerKeyBody = ownerKey ? ownerKey.keyBody : '';
  const ownerAuthLineB64 = ownerKey
    ? Buffer.from(ownerKey.authorizedLine, 'utf8').toString('base64')
    : '';

  return [
    '#!/bin/sh',
    'set -eu',
    '',
    'echo "==> [1/4] Khởi tạo user Linux gmtunnel (chỉ chuyển cổng, khóa shell & mật khẩu)..."',
    'if ! id -u gmtunnel >/dev/null 2>&1; then',
    '  sudo useradd -m -s /usr/sbin/nologin gmtunnel',
    'fi',
    "sudo usermod -p '*' -s /usr/sbin/nologin gmtunnel",
    'sudo mkdir -p /home/gmtunnel/.ssh',
    'sudo touch /home/gmtunnel/.ssh/authorized_keys',
    'sudo chmod 700 /home/gmtunnel/.ssh',
    'sudo chmod 600 /home/gmtunnel/.ssh/authorized_keys',
    'sudo chown -R gmtunnel:gmtunnel /home/gmtunnel/.ssh',
    '',
    'echo "==> [2/4] Khóa cứng cấu hình OpenSSH cho riêng user gmtunnel (an toàn với sshd -t)..."',
    'BACKUP_DIR="/tmp/gm_sshd_backup_$$"',
    'mkdir -p "$BACKUP_DIR"',
    'sudo cp /etc/ssh/sshd_config "$BACKUP_DIR/sshd_config"',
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
    '    PasswordAuthentication no',
    '    KbdInteractiveAuthentication no',
    '    PubkeyAuthentication yes',
    '    AllowTcpForwarding local',
    `    PermitOpen ${PERMIT_OPEN_SSHD}`,
    '    PermitTTY no',
    '    X11Forwarding no',
    '    AllowAgentForwarding no',
    '    PermitTunnel no',
    '    ForceCommand /bin/false',
    '# END GIFTMATCH TUNNEL',
    'EOF_SSHD',
    ')',
    '',
    'TARGET_DROPIN="/etc/ssh/sshd_config.d/99-giftmatch-tunnel.conf"',
    'USED_DROPIN=0',
    'if [ -d /etc/ssh/sshd_config.d ] && sudo grep -Eq "^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\\.d/\\*\\.conf" /etc/ssh/sshd_config; then',
    '  printf "%s\\n" "$CONF_BLOCK" | sudo tee "$TARGET_DROPIN" >/dev/null',
    '  sudo chmod 644 "$TARGET_DROPIN"',
    '  USED_DROPIN=1',
    'else',
    '  sudo sed -i "/^# BEGIN GIFTMATCH TUNNEL$/,/^# END GIFTMATCH TUNNEL$/d" /etc/ssh/sshd_config',
    '  printf "\\n%s\\n" "$CONF_BLOCK" | sudo tee -a /etc/ssh/sshd_config >/dev/null',
    'fi',
    '',
    'if ! sudo sshd -t; then',
    '  echo "[LỖI] sshd -t không hợp lệ — đang hoàn tác về cấu hình SSH ban đầu!" >&2',
    '  sudo cp "$BACKUP_DIR/sshd_config" /etc/ssh/sshd_config',
    '  [ "$USED_DROPIN" -eq 1 ] && sudo rm -f "$TARGET_DROPIN"',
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
    'echo "  ✓ Đã kích hoạt OpenSSH Tunnel-Only cho user gmtunnel."',
    '',
    ownerKeyBody
      ? [
          'echo "==> [3/4] Đăng ký SSH Public Key máy của bạn vào gmtunnel..."',
          `OWNER_BODY="${ownerKeyBody}"`,
          `OWNER_LINE=$(echo "${ownerAuthLineB64}" | base64 -d)`,
          'sudo grep -vF "$OWNER_BODY" /home/gmtunnel/.ssh/authorized_keys > /tmp/gm_ak_$$ || true',
          'printf "%s\\n" "$OWNER_LINE" >> /tmp/gm_ak_$$',
          'sudo mv /tmp/gm_ak_$$ /home/gmtunnel/.ssh/authorized_keys',
          'sudo chmod 600 /home/gmtunnel/.ssh/authorized_keys',
          'sudo chown gmtunnel:gmtunnel /home/gmtunnel/.ssh/authorized_keys',
          'echo "  ✓ Đã thêm SSH key máy của bạn vào gmtunnel."',
        ].join('\n')
      : 'echo "==> [3/4] Bỏ qua thêm key cục bộ (không tìm thấy key trên máy bạn)."',
    '',
    'echo "==> [4/4] Tạo tài khoản PostgreSQL giới hạn quyền gm_dev trên cả 5 DB..."',
    'APP_DIR="/var/www/gift_match/gift-match-back-end"',
    'ENV_FILE="$APP_DIR/.env"',
    'if [ ! -f "$ENV_FILE" ]; then',
    '  echo "[LỖI] Không tìm thấy $ENV_FILE trên VPS." >&2',
    '  exit 1',
    'fi',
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
    'echo "✅ THIẾT LẬP BẢO MẬT CÁCH 1 THÀNH CÔNG TRÊN VPS!"',
    'echo "  - SSH Tunnel-Only user: gmtunnel (chỉ dùng SSH Key, KHÔNG mở được shell)"',
    'echo "  - PostgreSQL Dev user:  gm_dev (chỉ SELECT/INSERT/UPDATE/DELETE, KHÔNG DROP/TRUNCATE)"',
    'echo "--------------------------------------------------------------------"',
    'echo "📋 COPY ĐOẠN .ENV BÊN DƯỚI GỬI VÀO NHÓM KÍN CHO 4 THÀNH VIÊN:"',
    'echo "--------------------------------------------------------------------"',
    'sudo cat "$TEAM_ENV_FILE"',
    'echo "===================================================================="',
    '',
  ].join('\n');
}

function buildAddKeyScript(parsedKey) {
  const authLineB64 = Buffer.from(parsedKey.authorizedLine, 'utf8').toString(
    'base64',
  );
  return [
    '#!/bin/sh',
    'set -eu',
    'if ! id -u gmtunnel >/dev/null 2>&1; then',
    '  echo "[LỖI] User gmtunnel chưa tồn tại trên VPS. Hãy chạy trước: npm run tunnel:admin:setup" >&2',
    '  exit 1',
    'fi',
    'sudo mkdir -p /home/gmtunnel/.ssh',
    'sudo touch /home/gmtunnel/.ssh/authorized_keys',
    `KEY_BODY="${parsedKey.keyBody}"`,
    `AUTH_LINE=$(echo "${authLineB64}" | base64 -d)`,
    'sudo grep -vF "$KEY_BODY" /home/gmtunnel/.ssh/authorized_keys > /tmp/gm_ak_$$ || true',
    'printf "%s\\n" "$AUTH_LINE" >> /tmp/gm_ak_$$',
    'sudo mv /tmp/gm_ak_$$ /home/gmtunnel/.ssh/authorized_keys',
    'sudo chmod 700 /home/gmtunnel/.ssh',
    'sudo chmod 600 /home/gmtunnel/.ssh/authorized_keys',
    'sudo chown -R gmtunnel:gmtunnel /home/gmtunnel/.ssh',
    `echo "✅ Đã cấp quyền SSH Tunnel (chỉ nối cổng, không mở shell) cho: ${parsedKey.comment}"`,
    '',
  ].join('\n');
}

function buildListKeysScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    'AK="/home/gmtunnel/.ssh/authorized_keys"',
    'if ! sudo test -f "$AK"; then',
    '  echo "(Chưa có SSH Key nào trong gmtunnel)"',
    '  exit 0',
    'fi',
    'echo "=== DANH SÁCH THÀNH VIÊN ĐƯỢC CẤP QUYỀN SSH TUNNEL (gmtunnel) ==="',
    'sudo awk \'{ if (NF >= 4) printf "  %2d) %-24s (%s %s...)\\n", NR, $NF, $(NF-2), substr($(NF-1), 1, 18) }\' "$AK"',
    '',
  ].join('\n');
}

function buildRemoveKeyScript(pattern) {
  const safePattern = pattern.replace(/[^A-Za-z0-9._@+/=-]/g, '');
  if (!safePattern || safePattern.length < 2) {
    throw new Error(
      'Vui lòng truyền tên hoặc một đoạn key dài tối thiểu 2 ký tự để thu hồi quyền.',
    );
  }
  return [
    '#!/bin/sh',
    'set -eu',
    'AK="/home/gmtunnel/.ssh/authorized_keys"',
    'if ! sudo test -f "$AK"; then',
    '  echo "Không tìm thấy $AK trên VPS."',
    '  exit 1',
    'fi',
    `PATTERN="${safePattern}"`,
    'BEFORE=$(sudo wc -l < "$AK")',
    'sudo grep -vF "$PATTERN" "$AK" > /tmp/gm_ak_$$ || true',
    'AFTER=$(wc -l < /tmp/gm_ak_$$)',
    'if [ "$BEFORE" -eq "$AFTER" ]; then',
    '  rm -f /tmp/gm_ak_$$',
    '  echo "[THÔNG BÁO] Không tìm thấy key nào khớp với: $PATTERN"',
    '  exit 0',
    'fi',
    'sudo mv /tmp/gm_ak_$$ "$AK"',
    'sudo chmod 600 "$AK"',
    'sudo chown gmtunnel:gmtunnel "$AK"',
    'echo "✅ Đã thu hồi $((BEFORE - AFTER)) SSH key khớp với: $PATTERN"',
    '',
  ].join('\n');
}

function buildTeamEnvScript() {
  return [
    '#!/bin/sh',
    'set -eu',
    'TEAM_ENV_FILE="/var/www/gift_match/gift-match-back-end/.env.team"',
    'if ! sudo test -f "$TEAM_ENV_FILE"; then',
    '  echo "[LỖI] Chưa có $TEAM_ENV_FILE. Hãy chạy trước: npm run tunnel:admin:setup" >&2',
    '  exit 1',
    'fi',
    'echo "--------------------------------------------------------------------"',
    'echo "📋 ĐOẠN .ENV AN TOÀN GỬI CHO CÁC THÀNH VIÊN:"',
    'echo "--------------------------------------------------------------------"',
    'sudo cat "$TEAM_ENV_FILE"',
    'echo "--------------------------------------------------------------------"',
    '',
  ].join('\n');
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const dryRun = rawArgs.includes('--dry-run');
  const args = rawArgs.filter((a) => a !== '--dry-run');
  const subcommand = (args[0] ?? 'help').toLowerCase();
  const { host, port } = getAdminSshConfig();

  if (subcommand === 'setup') {
    const ownerKey = ensureLocalOwnerPublicKey(dryRun);
    const script = buildSetupScript(ownerKey, host, port);
    await runRemoteScriptInteractive(
      script,
      'Thiết lập gmtunnel + gm_dev (Cách 1)',
      dryRun,
    );
    return;
  }

  if (subcommand === 'add-key') {
    const keyInput = args[1];
    const customLabel = args[2];
    if (!keyInput) {
      console.error(
        'Thiếu SSH Public Key.\nCách dùng: npm run tunnel:admin:add-key -- "ssh-ed25519 AAAA... ten-thanh-vien"',
      );
      process.exit(1);
    }
    const parsed = validateAndNormalizePubKey(
      keyInput,
      customLabel || 'teammate',
    );
    const script = buildAddKeyScript(parsed);
    await runRemoteScriptInteractive(
      script,
      `Cấp quyền SSH Tunnel cho ${parsed.comment}`,
      dryRun,
    );
    return;
  }

  if (subcommand === 'list-keys') {
    await runRemoteScriptInteractive(
      buildListKeysScript(),
      'Danh sách SSH Key đang có quyền Tunnel',
      dryRun,
    );
    return;
  }

  if (subcommand === 'remove-key') {
    const target = args[1];
    if (!target) {
      console.error(
        'Thiếu tên thành viên hoặc đoạn key cần xóa.\nCách dùng: npm run tunnel:admin:remove-key -- ten-thanh-vien',
      );
      process.exit(1);
    }
    await runRemoteScriptInteractive(
      buildRemoveKeyScript(target),
      `Thu hồi quyền SSH Tunnel (${target})`,
      dryRun,
    );
    return;
  }

  if (subcommand === 'team-env') {
    await runRemoteScriptInteractive(
      buildTeamEnvScript(),
      'Hiển thị đoạn .env an toàn (gm_dev) cho nhóm',
      dryRun,
    );
    return;
  }

  console.log('GiftMatch VPS Tunnel Admin CLI (dành cho chủ VPS):');
  console.log('  npm run tunnel:admin:setup');
  console.log('  npm run tunnel:admin:add-key -- "ssh-ed25519 AAAA... ten-thanh-vien"');
  console.log('  npm run tunnel:admin:list-keys');
  console.log('  npm run tunnel:admin:remove-key -- ten-thanh-vien');
  console.log('  npm run tunnel:admin:team-env');
}

main().catch((err) => {
  console.error('\n[LỖI TUNNEL ADMIN]:', err instanceof Error ? err.message : err);
  process.exit(1);
});

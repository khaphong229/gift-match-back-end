#!/usr/bin/env node
/**
 * GiftMatch Smart SSH Tunnel — Mô hình Option A (Hybrid Local Gateway + Shared Server DB).
 *
 * Dùng cho 5 thành viên khi code Backend ở máy cá nhân:
 * - Forward PostgreSQL (5432, đủ 5 DB), Adminer (8085) và 4 Backend Services còn lại từ VPS
 *   (`ssh -p 24700 gmtunnel@103.72.97.84`, xác thực bằng SSH Key — không chia sẻ pass VPS!)
 *   về `127.0.0.1` trên máy local.
 * - Chừa trống đúng cổng của service bạn đang sửa + cổng 8080 (API Gateway local).
 * - File `.env` local giữ nguyên `localhost`, không cần sửa IP qua lại!
 *
 * Cách dùng:
 *   npm run tunnel:keygen    # Lần đầu: tạo/in SSH Public Key gửi Trưởng nhóm cấp quyền
 *   npm run tunnel:db        # Chỉ nối Postgres (:5432) + Adminer (:8085)
 *   npm run tunnel:user      # Tú sửa user-service (:3001) ở local, 4 service kia chạy trên Server
 *   npm run tunnel:catalog   # Phong sửa catalog-service (:3002) ở local
 *   npm run tunnel:matching  # Minh sửa matching-service (:3003) ở local
 *   npm run tunnel:reminder  # Hòa sửa reminder-service (:3004) ở local
 *   npm run tunnel:billing   # Phúc sửa billing-service (:3005) ở local
 *   node scripts/ssh-tunnel.mjs all --exclude=3002,3003   # Sửa cùng lúc 2 service ở local
 *   node scripts/ssh-tunnel.mjs catalog --dry-run         # In lệnh SSH mà không mở kết nối
 */

import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const BACKEND_ROOT = resolve(__dirname, '..');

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
    const rawVal = line.slice(eqIndex + 1).trim();
    let val = rawVal;
    if (
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
    ) {
      val = rawVal.slice(1, -1);
    } else {
      const commentIdx = rawVal.indexOf(' #');
      if (commentIdx >= 0) {
        val = rawVal.slice(0, commentIdx).trim();
      }
    }
    if (key && !preExistingKeys.has(key)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const SERVICE_PORTS = {
  user: { port: 3001, label: 'SVC-1 user-service (Tú)' },
  catalog: { port: 3002, label: 'SVC-2 catalog-service (Phong)' },
  matching: { port: 3003, label: 'SVC-3 matching-service (Minh)' },
  reminder: { port: 3004, label: 'SVC-4 reminder-service (Hòa)' },
  billing: { port: 3005, label: 'SVC-5 billing-service (Phúc)' },
};

const INFRA_PORTS = [
  { port: 5432, label: 'PostgreSQL 17 (5 DBs chung của nhóm)' },
  { port: 8085, label: 'Adminer Web UI (http://localhost:8085)' },
];

function checkPortOccupied(port) {
  return new Promise((resolveCheck) => {
    const tester = net.createServer();
    tester.once('error', (err) => {
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        (err.code === 'EADDRINUSE' || err.code === 'EACCES')
      ) {
        resolveCheck(true);
      } else {
        resolveCheck(false);
      }
    });
    tester.once('listening', () => {
      tester.close(() => resolveCheck(false));
    });
    tester.listen({ port, host: '127.0.0.1', exclusive: true });
  });
}

function parseArgs(argv) {
  let mode = 'db';
  let dryRun = false;
  let keygen = false;
  let includeRabbitmq = false;
  const excludedPorts = new Set();

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--keygen' || arg === 'keygen') {
      keygen = true;
    } else if (arg === '--with-rabbitmq') {
      includeRabbitmq = true;
    } else if (arg.startsWith('--exclude=')) {
      const raw = arg.slice('--exclude='.length);
      for (const token of raw.split(',')) {
        const trimmed = token.trim().toLowerCase();
        if (trimmed in SERVICE_PORTS) {
          excludedPorts.add(SERVICE_PORTS[trimmed].port);
        } else {
          const num = Number(trimmed);
          if (Number.isInteger(num) && num > 0) excludedPorts.add(num);
        }
      }
    } else if (!arg.startsWith('-')) {
      mode = arg.toLowerCase();
    }
  }

  return { mode, dryRun, keygen, includeRabbitmq, excludedPorts };
}

function runKeygen() {
  const sshDir = join(homedir(), '.ssh');
  const edKeyPath = join(sshDir, 'id_ed25519');
  const edPubPath = `${edKeyPath}.pub`;
  const rsaPubPath = join(sshDir, 'id_rsa.pub');

  let pubPath = null;
  if (existsSync(edPubPath)) {
    pubPath = edPubPath;
  } else if (existsSync(rsaPubPath)) {
    pubPath = rsaPubPath;
  } else {
    console.log('==> Chưa có SSH Key trên máy bạn — đang tự tạo ~/.ssh/id_ed25519...');
    mkdirSync(sshDir, { recursive: true });
    let label = 'giftmatch-dev';
    try {
      const uname = userInfo().username.replace(/[^A-Za-z0-9._-]/g, '');
      if (uname) label = `${uname}@giftmatch`;
    } catch {
      // fallback default label
    }
    const res = spawnSync(
      'ssh-keygen',
      ['-t', 'ed25519', '-N', '', '-C', label, '-f', edKeyPath],
      { stdio: 'inherit' },
    );
    if (res.status !== 0 || !existsSync(edPubPath)) {
      console.error('\n[LỖI] Không thể chạy ssh-keygen. Hãy kiểm tra OpenSSH đã cài trên máy chưa.');
      process.exit(1);
    }
    pubPath = edPubPath;
  }

  const pubKey = readFileSync(pubPath, 'utf8').trim();
  console.log('\n====================================================================');
  console.log('🔑 SSH PUBLIC KEY CỦA MÁY BẠN (KHÔNG PHẢI MẬT KHẨU — GỬI CÔNG KHAI ĐƯỢC)');
  console.log(`Đường dẫn: ${pubPath}`);
  console.log('--------------------------------------------------------------------');
  console.log(pubKey);
  console.log('--------------------------------------------------------------------');
  console.log('👉 Copy NGUYÊN DÒNG ở trên gửi cho Trưởng nhóm để cấp quyền SSH Tunnel.');
  console.log('👉 Sau khi Trưởng nhóm báo đã thêm key, bạn chỉ cần chạy npm run tunnel:<service>');
  console.log('   (kết nối tự động, KHÔNG cần gõ mật khẩu Server!).');
  console.log('====================================================================\n');
}

async function main() {
  const { mode, dryRun, keygen, includeRabbitmq, excludedPorts } = parseArgs(
    process.argv.slice(2),
  );

  if (keygen) {
    runKeygen();
    return;
  }

  const validModes = ['db', 'all', ...Object.keys(SERVICE_PORTS)];
  if (!validModes.includes(mode)) {
    console.error(
      `Chế độ không hợp lệ: "${mode}". Chọn một trong: ${validModes.join(', ')}`,
    );
    process.exit(1);
  }

  const host = process.env.SSH_TUNNEL_HOST?.trim() || '103.72.97.84';
  const port = process.env.SSH_TUNNEL_PORT?.trim() || '24700';
  const user = process.env.SSH_TUNNEL_USER?.trim() || 'gmtunnel';
  const isKeyOnlyUser = user === 'gmtunnel';

  const forwardList = [...INFRA_PORTS];
  if (includeRabbitmq) {
    forwardList.push({ port: 5672, label: 'RabbitMQ AMQP' });
    forwardList.push({ port: 15672, label: 'RabbitMQ Management UI' });
  }

  if (mode !== 'db') {
    for (const [svcKey, svcInfo] of Object.entries(SERVICE_PORTS)) {
      if (svcKey === mode || excludedPorts.has(svcInfo.port)) {
        continue;
      }
      forwardList.push(svcInfo);
    }
  }

  const finalForwards = forwardList.filter((item) => !excludedPorts.has(item.port));

  const sshArgs = [
    '-N',
    '-p',
    port,
    '-o',
    'ConnectTimeout=10',
    '-o',
    'ExitOnForwardFailure=yes',
    '-o',
    'ServerAliveInterval=30',
    '-o',
    'ServerAliveCountMax=3',
  ];

  if (isKeyOnlyUser) {
    sshArgs.push('-o', 'PasswordAuthentication=no');
  }

  for (const fwd of finalForwards) {
    sshArgs.push('-L', `127.0.0.1:${fwd.port}:127.0.0.1:${fwd.port}`);
  }
  sshArgs.push(`${user}@${host}`);

  console.log('====================================================================');
  console.log(`GiftMatch Smart SSH Tunnel (Mode: ${mode.toUpperCase()})`);
  console.log(`Server: ssh -p ${port} ${user}@${host} (giftmatch.io.vn)`);
  console.log('--------------------------------------------------------------------');
  console.log('Các cổng được chuyển tiếp từ Server về localhost:');
  for (const fwd of finalForwards) {
    console.log(`  - localhost:${fwd.port}  -->  VPS 127.0.0.1:${fwd.port}  (${fwd.label})`);
  }
  if (mode in SERVICE_PORTS) {
    console.log('--------------------------------------------------------------------');
    console.log(
      `Cổng ĐỂ TRỐNG cho bạn chạy code local: :8080 (api-gateway) & :${SERVICE_PORTS[mode].port} (${SERVICE_PORTS[mode].label})`,
    );
    console.log(`Bước tiếp theo mở 2 terminal mới chạy:`);
    console.log(`  1) npm run start:gateway:dev`);
    console.log(`  2) npm run start:${mode}:dev`);
  }
  console.log('====================================================================');

  if (dryRun) {
    console.log(`[DRY-RUN] Lệnh SSH: ssh ${sshArgs.join(' ')}`);
    return;
  }

  const busyPorts = [];
  for (const fwd of finalForwards) {
    if (await checkPortOccupied(fwd.port)) {
      busyPorts.push(fwd);
    }
  }

  if (busyPorts.length > 0) {
    console.error('\n[LỖI] Phát hiện cổng local đang bị chiếm dụng:');
    for (const b of busyPorts) {
      console.error(`  - Cổng ${b.port} (${b.label}) đang được tiến trình khác sử dụng.`);
    }
    console.error(
      '\nGợi ý: Nếu Docker local đang chạy Postgres/Backend, hãy dừng trước bằng:\n  docker compose stop postgres adminer user-service catalog-service matching-service reminder-service billing-service\n',
    );
    process.exit(1);
  }

  console.log('Đang mở SSH Tunnel... (Nhấn Ctrl+C để ngắt kết nối)');
  console.log('Lưu ý:');
  if (isKeyOnlyUser) {
    console.log('  - Đang xác thực tự động bằng SSH Key (user gmtunnel — KHÔNG cần mật khẩu Server).');
    console.log('  - Nếu lần đầu kết nối hiện "Are you sure you want to continue connecting", gõ yes rồi Enter.');
  } else {
    console.log('  - Khi hiện "password:", lúc gõ mật khẩu sẽ KHÔNG hiện ký tự (cứ gõ đủ rồi bấm Enter).');
  }
  console.log('  - Chế độ ssh -N chỉ mở đường hầm chuyển cổng, KHÔNG mở dòng lệnh Linux trên VPS.\n');

  const child = spawn('ssh', sshArgs, { stdio: 'inherit' });

  const probePort = finalForwards[0]?.port;
  let tunnelReady = false;
  let probing = false;
  let readyTimer = null;

  const stopWatcher = () => {
    if (readyTimer) {
      clearInterval(readyTimer);
      readyTimer = null;
    }
  };

  if (probePort) {
    readyTimer = setInterval(async () => {
      if (tunnelReady || probing) return;
      probing = true;
      try {
        const bound = await checkPortOccupied(probePort);
        if (bound && !tunnelReady) {
          tunnelReady = true;
          stopWatcher();
          console.log('\n====================================================================');
          console.log(`✅ KẾT NỐI SSH TUNNEL THÀNH CÔNG TỚI SERVER (${host})!`);
          console.log('Các cổng đã sẵn sàng trên máy bạn:');
          for (const fwd of finalForwards) {
            const endpoint =
              fwd.port === 8085
                ? 'http://localhost:8085'
                : `localhost:${fwd.port}`;
            console.log(`  - ${endpoint.padEnd(23)} (${fwd.label})`);
          }
          console.log('--------------------------------------------------------------------');
          console.log('👉 GIỮ NGUYÊN cửa sổ Terminal này đang chạy (đừng tắt!).');
          if (mode in SERVICE_PORTS) {
            console.log('👉 Mở Terminal MỚI để chạy code local:');
            console.log('   1) npm run start:gateway:dev');
            console.log(`   2) npm run start:${mode}:dev`);
          } else {
            console.log('👉 Mở Terminal MỚI để thao tác DB hoặc chạy app:');
            console.log('   - Kiểm tra DB:       npm run db:verify');
            console.log('   - Nạp data thật:     npm run db:bootstrap');
            console.log('   - Xem DB giao diện:  http://localhost:8085');
          }
          console.log('   (Nhấn Ctrl+C tại cửa sổ này khi muốn ngắt kết nối)');
          console.log('====================================================================\n');
        }
      } finally {
        probing = false;
      }
    }, 500);
  }

  child.on('error', (err) => {
    stopWatcher();
    console.error(`Không thể chạy lệnh ssh: ${err.message}`);
    process.exit(1);
  });

  child.on('exit', (code) => {
    stopWatcher();
    if (isKeyOnlyUser && !tunnelReady && code === 255) {
      console.error('\n====================================================================');
      console.error('[CHƯA KẾT NỐI ĐƯỢC SSH KEY TỚI gmtunnel]');
      console.error('Có thể SSH Public Key máy bạn chưa được Trưởng nhóm thêm vào VPS.');
      console.error('Cách xử lý (chỉ làm 1 lần):');
      console.error('  1) Chạy lệnh:  npm run tunnel:keygen');
      console.error('  2) Copy dòng ssh-ed25519 ... gửi cho Trưởng nhóm thêm vào VPS.');
      console.error('  3) Chạy lại lệnh tunnel này sau khi Trưởng nhóm xác nhận.');
      console.error('====================================================================\n');
    }
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

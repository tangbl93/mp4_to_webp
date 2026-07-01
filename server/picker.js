// 原生目录/文件选择器：浏览器无法把真实绝对路径交给后端，
// 故由后端调系统对话框（mac: osascript；win: PowerShell），返回绝对路径。
const { exec } = require('child_process');

function run(cmd, timeoutMs = 300000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout, stderr) =>
      resolve({ err, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() }));
  });
}

// Windows：PowerShell 用 -EncodedCommand（脚本经 UTF-16LE → base64），
// 彻底避开 cmd.exe 引号转义与中文编码问题。脚本末尾 Write-Output 保证只输出路径。
function runPowerShell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return run(`powershell -NoProfile -STA -OutputFormat Text -EncodedCommand ${encoded}`);
}

async function pickFolder() {
  if (process.platform === 'darwin') {
    const { err, stdout } = await run(
      `osascript -e 'POSIX path of (choose folder with prompt "选择视频所在目录")'`);
    if (err) return null; // 用户取消
    return stdout.replace(/\/$/, '');
  }
  // Windows
  const { stdout } = await runPowerShell(
    "Add-Type -AssemblyName System.Windows.Forms; " +
    "$d = New-Object System.Windows.Forms.FolderBrowserDialog; " +
    "$d.Description = '选择视频所在目录'; " +
    "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }");
  return stdout || null;
}

async function pickFile() {
  if (process.platform === 'darwin') {
    const { err, stdout } = await run(
      `osascript -e 'POSIX path of (choose file of type {"public.mpeg-4","public.movie","public.avi","public.video"} with prompt "选择一个视频文件")'`);
    if (!err && stdout) return stdout;
    // 兜底：不限定类型
    const r2 = await run(`osascript -e 'POSIX path of (choose file with prompt "选择一个视频文件")'`);
    return r2.err ? null : r2.stdout;
  }
  // Windows
  const { stdout } = await runPowerShell(
    "Add-Type -AssemblyName System.Windows.Forms; " +
    "$d = New-Object System.Windows.Forms.OpenFileDialog; " +
    "$d.Filter = '视频 (*.mp4;*.mov;*.mkv;*.avi)|*.mp4;*.mov;*.mkv;*.avi|所有文件 (*.*)|*.*'; " +
    "if ($d.ShowDialog() -eq 'OK') { Write-Output $d.FileName }");
  return stdout || null;
}

module.exports = { pickFolder, pickFile };

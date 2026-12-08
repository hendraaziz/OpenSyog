/** Decoder password SQLyog (.sycs) — rotl1 per byte setelah base64. Recovery milik sendiri. */
const fs = require("fs");
const raw = fs.readFileSync(process.argv[2], "utf8");
const conns = [];
let cur = null;
for (const line of raw.split(/\r?\n/)) {
  const sec = line.match(/^\[(.+)\]$/);
  if (sec) { cur = { name: "" }; conns.push(cur); continue; }
  const kv = line.match(/^(\w+)=(.*)$/);
  if (kv && cur) cur[kv[1]] = kv[2];
}
const rotl1 = (b) => ((b << 1) | (b >> 7)) & 0xff;
const dec = (s) => s ? Buffer.from(s, "base64").map(rotl1).toString("latin1") : "";

for (const c of conns) {
  const pw = dec(c.Password);
  const ssh = dec(c.SshPwd);
  console.log(
    `${c.Name}\n  mysql: ${c.User}@${c.Host}:${c.Port}  pw="${pw}"` +
    (c.SSH === "1" ? `\n  ssh:   ${c.SshUser}@${c.SshHost}:${c.SshPort}  pw="${ssh}"` : "")
  );
}

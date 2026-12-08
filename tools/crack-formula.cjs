/**
 * SQLyog .sycs decoder — brute force formula XOR/chained.
 * Recovery password milik sendiri saja.
 */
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
const ciphers = [];
for (const c of conns) {
  if (c.Password) ciphers.push(Buffer.from(c.Password, "base64"));
  if (c.SshPwd) ciphers.push(Buffer.from(c.SshPwd, "base64"));
}
const good = (b) => (b >= 0x30 && b <= 0x39) || (b >= 0x61 && b <= 0x7a) || (b >= 0x41 && b <= 0x5a) || b === 0x21 || b === 0x40 || b === 0x23 || b === 0x24 || b === 0x5f || b === 0x2d || b === 0x2e;
const score = (buf) => buf.reduce((s, b) => s + (good(b) ? 1 : 0), 0) / buf.length;

const formulas = {
  // dec[i] = enc[i] ^ enc[i-1] ^ C ; enc[-1]=seed
  prev_enc: (e, i, p, C, seed) => e[i] ^ (i === 0 ? seed : e[i - 1]) ^ C,
  // dec[i] = enc[i] ^ dec[i-1] ^ C
  prev_dec: (e, i, d, C, seed) => e[i] ^ (i === 0 ? seed : d[i - 1]) ^ C,
  // dec[i] = enc[i] ^ (C + i)
  pos_add: (e, i) => e[i] ^ ((0x00 + i) & 0xff),
  // dec[i] = enc[i] ^ C
  const_: (e, i, d, C) => e[i] ^ C,
};

let best = [];
for (const [name, f] of Object.entries(formulas)) {
  for (let C = 0; C < 256; C++) {
    for (let seed = 0; seed < 256; seed += (name === "const_" || name === "pos_add" ? 256 : 1)) {
      let tot = 0, n = 0;
      const sample = [];
      for (const e of ciphers) {
        const d = new Array(e.length);
        for (let i = 0; i < e.length; i++) d[i] = f(e, i, d, C, seed) & 0xff;
        tot += score(Buffer.from(d)); n++;
        if (sample.length < 3) sample.push(Buffer.from(d).toString("latin1"));
      }
      const avg = tot / n;
      if (avg > 0.9) best.push({ name, C, seed, avg, sample });
    }
  }
}
best.sort((a, b) => b.avg - a.avg);
for (const b of best.slice(0, 8))
  console.log(`${b.name} C=${b.C} seed=${b.seed} avg=${b.avg.toFixed(3)}\n  ${b.sample.join("\n  ")}`);
if (best.length === 0) console.log("tidak ada formula yang cocok");

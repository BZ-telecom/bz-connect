// Trouve le port SIP (UDP) d'un PBX : envoie un OPTIONS sur chaque port d'une plage
// et note ceux qui répondent. Un seul message par port, sans authentification.
// node tests/sip-port-scan.cjs sip04.bztelecom.ca 5060 5300   → Claude outputs\sip-port-scan.txt
const dgram = require("node:dgram");
const dns = require("node:dns/promises");
const fs = require("node:fs");
const path = require("node:path");
const nodeCrypto = require("node:crypto");

const [host = "sip04.bztelecom.ca", from = "5060", to = "5300"] = process.argv.slice(2);
const out = [];
const log = (s) => {
  out.push(s);
  console.log(s);
};
const rand = () => nodeCrypto.randomBytes(5).toString("hex");

(async () => {
  log(`Recherche du port SIP de ${host}, ports ${from} a ${to} (${new Date().toISOString()})`);
  const { address } = await dns.lookup(host, { family: 4 });
  log(`DNS : ${host} -> ${address}`);
  const sock = dgram.createSocket("udp4");
  await new Promise((r) => sock.bind(0, r));
  const local = sock.address().port;
  const found = new Map();
  sock.on("message", (msg, rinfo) => {
    const first = msg.toString().split("\r\n")[0];
    const ua = (msg.toString().match(/^(User-Agent|Server):\s*(.+)$/im) || [])[2] || "";
    if (!found.has(rinfo.port)) found.set(rinfo.port, `${first}${ua ? " (" + ua.trim() + ")" : ""}`);
  });
  for (let p = Number(from); p <= Number(to); p++) {
    const msg =
      `OPTIONS sip:${host}:${p} SIP/2.0\r\n` +
      `Via: SIP/2.0/UDP 0.0.0.0:${local};branch=z9hG4bK${rand()};rport\r\n` +
      `Max-Forwards: 70\r\nFrom: <sip:probe@${host}>;tag=${rand()}\r\nTo: <sip:${host}>\r\n` +
      `Call-ID: ${rand()}@probe\r\nCSeq: 1 OPTIONS\r\nUser-Agent: BZ-Connect-probe\r\nContent-Length: 0\r\n\r\n`;
    sock.send(msg, p, address);
    await new Promise((r) => setTimeout(r, 15));
  }
  await new Promise((r) => setTimeout(r, 4000));
  sock.close();
  if (!found.size) log("Aucune reponse : port hors de la plage, ou PBX qui ignore les OPTIONS de cette adresse.");
  for (const [p, first] of [...found].sort((a, b) => a[0] - b[0])) log(`  PORT ${p} : ${first}`);
  const file = path.join(__dirname, "..", "Claude outputs", "sip-port-scan.txt");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.join("\r\n") + "\r\n");
  log(`Rapport : ${file}`);
})().catch((e) => log(`Erreur : ${e.message}`));

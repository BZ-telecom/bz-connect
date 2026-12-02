// Diagnostic réseau SIP : envoie OPTIONS et REGISTER (sans mot de passe) en UDP vers un serveur
// et note toutes les réponses, avec leur adresse d'origine. Essaie aussi une connexion TCP.
// node tests/sip-probe.cjs sip111.bztelecom.ca 5174 [extension]   → release-test\sip-probe.txt
const dgram = require("node:dgram");
const dns = require("node:dns/promises");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const nodeCrypto = require("node:crypto");

const [host = "sip111.bztelecom.ca", port = "5174", ext = "111"] = process.argv.slice(2);
const out = [];
const log = (s) => {
  out.push(s);
  console.log(s);
};
const rand = () => nodeCrypto.randomBytes(5).toString("hex");

(async () => {
  log(`Sonde SIP vers ${host}:${port} (${new Date().toISOString()})`);
  const { address } = await dns.lookup(host, { family: 4 });
  log(`DNS : ${host} -> ${address}`);

  const sock = dgram.createSocket("udp4");
  await new Promise((r) => sock.bind(0, r));
  const local = sock.address().port;
  sock.on("message", (msg, rinfo) => {
    const first = msg.toString().split("\r\n")[0];
    const same = rinfo.address === address ? "meme adresse" : "AUTRE ADRESSE";
    log(`  recu de ${rinfo.address}:${rinfo.port} (${same}) : ${first}`);
  });

  const request = (method) => {
    const callId = rand();
    const uri = method === "REGISTER" ? `sip:${host}` : `sip:${host}:${port}`;
    const lines = [
      `${method} ${uri} SIP/2.0`,
      `Via: SIP/2.0/UDP 0.0.0.0:${local};branch=z9hG4bK${rand()};rport`,
      `Max-Forwards: 70`,
      `From: <sip:${ext}@${host}>;tag=${rand()}`,
      `To: <sip:${ext}@${host}>`,
      `Call-ID: ${callId}`,
      `CSeq: 1 ${method}`,
      `Contact: <sip:${ext}@0.0.0.0:${local};transport=udp>`,
      ...(method === "REGISTER" ? ["Expires: 0"] : []),
      `User-Agent: Bz-Direct-sonde`,
      `Content-Length: 0`,
      "",
      "",
    ];
    sock.send(Buffer.from(lines.join("\r\n")), Number(port), address);
    log(`envoye ${method} depuis le port local ${local}`);
  };

  request("OPTIONS");
  await new Promise((r) => setTimeout(r, 3000));
  request("REGISTER");
  await new Promise((r) => setTimeout(r, 4000));
  sock.close();

  await new Promise((resolve) => {
    const s = net.connect({ host: address, port: Number(port), timeout: 3000 });
    s.on("connect", () => {
      log(`TCP ${port} : connexion acceptee`);
      s.destroy();
      resolve();
    });
    s.on("timeout", () => {
      log(`TCP ${port} : pas de reponse (delai depasse)`);
      s.destroy();
      resolve();
    });
    s.on("error", (e) => {
      log(`TCP ${port} : ${e.code || e.message}`);
      resolve();
    });
  });

  if (!out.some((l) => l.startsWith("  recu"))) log("AUCUNE reponse UDP recue.");
  const file = path.join(__dirname, "..", "release-test", "sip-probe.txt");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.join("\r\n"), "utf8");
})().catch((e) => {
  log(`ERREUR ${e.message}`);
  fs.writeFileSync(path.join(__dirname, "..", "release-test", "sip-probe.txt"), out.join("\r\n"), "utf8");
});

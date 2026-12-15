#!/usr/bin/env node
'use strict';
/* Schnelltest von Server, API, Export/Import und WebSocket – ohne Desktop-Oberfläche. Aufruf: npm test */
const os = require('os');
const fs = require('fs');
const path = require('path');
const { CueServer } = require('../src/server/index');

let failed = 0, passed = 0;
const ok = (cond, msg) => { if (cond) { passed++; console.log('  ✔ ' + msg); } else { failed++; console.log('  ✖ ' + msg); } };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuegfx-test-'));
  const server = new CueServer({ dataDir: dir, port: 0 + 4590 + Math.floor(Math.random() * 300), host: '127.0.0.1' });
  await server.start();
  const base = `http://127.0.0.1:${server.port}`;
  const get = async (p, opts) => { const r = await fetch(base + p, opts); const ct = r.headers.get('content-type') || ''; return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  const cmd = (c, args) => get('/api/cmd', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd: c, args }) });
  console.log(`CueGFX-Test auf ${base}`);

  console.log('Seiten');
  for (const p of ['/control', '/output/1', '/output/preview', '/audience', '/shared/graphic-types.js', '/output/renderers.js', '/shared/frame-draw.js', '/control/framebuilder.js']) ok((await get(p)).status === 200, `GET ${p}`);
  ok((await get('/output/../../package.json')).status === 404, 'Pfad-Traversal wird abgewiesen');

  console.log('Grafiken & Befehle');
  const list = (await get('/api/graphics')).body;
  ok(Array.isArray(list) && list.length >= 5, `Demo-Projekt mit ${list.length} Grafiken`);
  const add = (await cmd('graphic.add', { type: 'lowerthird', name: 'Test LT' })).body;
  ok(add.ok && add.result.id, 'Grafik anlegen');
  await get('/api/graphics/Test%20LT/show');
  ok(server.project.graphics.find((g) => g.name === 'Test LT').live === true, 'Einblenden per Name (GET)');
  await get('/api/graphics/Test%20LT/update?name=Erika&title=Regie');
  const lt = server.project.graphics.find((g) => g.name === 'Test LT');
  ok(lt.data.name === 'Erika' && lt.data.title === 'Regie', 'Felder per URL ändern');
  await get('/api/graphics/Test%20LT/toggle');
  ok(lt.live === false, 'Umschalten');
  await get(`/api/graphics/${lt.id}/preview`);
  await get('/api/take');
  ok(lt.live === true && lt.preview === false, 'Vorschau + TAKE');
  await get('/api/hide-all');
  ok(!server.project.graphics.some((g) => g.live), 'Alles ausblenden');

  const timerId = (await cmd('graphic.add', { type: 'timer' })).body.result.id;
  await get(`/api/graphics/${timerId}/timer-set?seconds=1:30`);
  await get(`/api/graphics/${timerId}/timer-start`);
  const t = server.project.graphics.find((g) => g.id === timerId).data.timer;
  ok(t.duration === 90 && t.running, 'Timer setzen (mm:ss) und starten');
  await get(`/api/graphics/${timerId}/timer-add?seconds=30`);
  ok(t.duration === 120, 'Timer +30 s');

  const scoreId = (await cmd('graphic.add', { type: 'score' })).body.result.id;
  await get(`/api/graphics/${scoreId}/score?team=b&delta=3`);
  ok(server.project.graphics.find((g) => g.id === scoreId).data.scoreB === 3, 'Spielstand +3');
  const sg = () => server.project.graphics.find((g) => g.id === scoreId).data;
  const ta = await cmd('score.team.add', { id: scoreId, name: 'Grün' });
  await get(`/api/graphics/${scoreId}/team-add?name=Gelb`);
  ok(ta.body.result.team === 'c' && sg().moreTeams.length === 2 && sg().moreTeams[1].name === 'Gelb', 'Spielstand: weitere Teams anlegen (Befehl + URL)');
  await get(`/api/graphics/${scoreId}/score?team=c&delta=5`); await cmd('score.add', { id: scoreId, team: 4, delta: 2 });
  await cmd('score.set', { id: scoreId, a: 1, d: 9 });
  ok(sg().moreTeams[0].score === 5 && sg().moreTeams[1].score === 9 && sg().scoreA === 1 && sg().scoreB === 3, 'Spielstand: Punkte für Team C/D (Buchstabe, Nummer, setzen)');
  ok((await cmd('score.add', { id: scoreId, team: 'z' })).status === 400 && (await cmd('score.team.remove', { id: scoreId, team: 'b' })).status === 400, 'Spielstand: unbekanntes Team / A-B entfernen abgewiesen');
  await cmd('score.team.remove', { id: scoreId, team: 'c' }); await cmd('score.reset', { id: scoreId });
  ok(sg().moreTeams.length === 1 && sg().moreTeams[0].name === 'Gelb' && sg().moreTeams[0].score === 0 && sg().scoreB === 0, 'Spielstand: Team entfernen, alle auf 0');

  // Glücksrad
  const wId = (await cmd('graphic.add', { type: 'wheel', data: { entries: 'Eins\nZwei\nDrei', spinSeconds: 1, resultVar: 'gewinn' } })).body.result.id;
  const wd = () => server.project.graphics.find((g) => g.id === wId).data;
  const results = [];
  for (let i = 0; i < 6; i++) {
    const r = await get(`/api/graphics/${wId}/spin`);
    if (i === 0) ok((await get(`/api/graphics/${wId}/spin`)).status === 409, 'Glücksrad: Drehen während der Drehung abgewiesen');
    ok(r.body.ok, `Glücksrad: Drehung ${i + 1} gestartet`);
    await new Promise((res) => setTimeout(res, 1350));
    results.push(wd().wheel.result);
  }
  ok(results.every((x) => ['Eins', 'Zwei', 'Drei'].includes(x)) && results.every((x, i) => i === 0 || x !== results[i - 1]), `Glücksrad: Ergebnis nie zweimal hintereinander gleich (${results.join(', ')})`);
  const w0 = wd().wheel; const seg = 360 / 3; const local = ((360 - (w0.angle % 360)) % 360);
  ok(['Eins', 'Zwei', 'Drei'][Math.floor(local / seg)] === w0.result, 'Glücksrad: Zeiger steht auf dem gezogenen Feld');
  ok(wd().wheel.history.length === 6 && server.variables().gewinn === results[5], 'Glücksrad: Verlauf und Variable');
  await cmd('graphic.update', { id: wId, data: { removeWinner: true } });
  await get(`/api/graphics/${wId}/spin`); await new Promise((res) => setTimeout(res, 1350));
  await get(`/api/graphics/${wId}/spin`); await new Promise((res) => setTimeout(res, 1350));
  const ex = wd().wheel.excluded;
  ok(ex.length === 2 && ex[0] !== ex[1], 'Glücksrad: gezogene Felder werden aus dem Rad genommen');
  await cmd('wheel.refill', { id: wId });
  ok(wd().wheel.excluded.length === 0, 'Glücksrad: alle zurück ins Rad');

  // Rolltext: jeder Wert nur einmal
  const sId = (await cmd('graphic.add', { type: 'slot', data: { entries: 'A\nB\nC\nD', spinSeconds: 1, resultVar: 'los' } })).body.result.id;
  const sd = () => server.project.graphics.find((g) => g.id === sId).data;
  const got = [];
  for (let i = 0; i < 4; i++) {
    const r = await get(`/api/graphics/${sId}/roll`);
    if (i === 0) ok((await get(`/api/graphics/${sId}/roll`)).status === 409, 'Rolltext: Ziehen während des Rollens abgewiesen');
    ok(r.body.ok && sd().slot.strip[sd().slot.strip.length - 1] === sd().slot.target, `Rolltext: Ziehung ${i + 1}, Walze endet auf dem Ergebnis`);
    await new Promise((res) => setTimeout(res, 1350));
    got.push(sd().slot.result);
  }
  ok(new Set(got).size === 4 && got.every((x) => 'ABCD'.includes(x)), `Rolltext: jeder Wert genau einmal (${got.join(', ')})`);
  ok((await get(`/api/graphics/${sId}/roll`)).status === 409, 'Rolltext: alle gezogen → kein weiterer Wert');
  ok(server.variables().los === got[3] && sd().slot.history.length === 4, 'Rolltext: Variable und Verlauf');
  await get(`/api/graphics/${sId}/roll-reset`);
  ok(sd().slot.drawn.length === 0, 'Rolltext: zurücklegen');
  await cmd('graphic.update', { id: sId, data: { entries: 'X' } });
  await get(`/api/graphics/${sId}/roll`); await new Promise((res) => setTimeout(res, 1350));
  await cmd('graphic.update', { id: sId, data: { autoRefill: true } });
  ok((await get(`/api/graphics/${sId}/roll`)).body.ok, 'Rolltext: mit „von vorne“ geht es nach dem letzten Wert weiter');
  await new Promise((res) => setTimeout(res, 1350));

  // Rangliste
  const bId = (await cmd('graphic.add', { type: 'leaderboard' })).body.result.id;
  const bd = () => server.project.graphics.find((g) => g.id === bId).data;
  await get(`/api/graphics/${bId}/board?entry=Team%20Lila&delta=30`); await cmd('board.add', { id: bId, entry: 2, delta: -2 });
  await get(`/api/graphics/${bId}/board-entry?name=Team%20Neu`); await cmd('board.set', { id: bId, entry: 'team neu', value: 37 });
  const T = require('../public/shared/graphic-types.js');
  const rows = T.boardRows(bd());
  ok(bd().entries[4].score === 45 && bd().entries[1].score === 35 && bd().entries[5].score === 37, 'Rangliste: Punkte per Name/Nummer, Eintrag anlegen');
  ok(rows[0].name === 'Team Lila' && rows.map((r) => r.rank).join(',') === '1,2,3,3,5,6', `Rangliste: Sortierung und gemeinsame Plätze (${rows.map((r) => r.rank).join(',')})`);
  ok(T.boardRows(Object.assign({}, bd(), { ties: 'dense' })).map((r) => r.rank).join(',') === '1,2,3,3,4,5', 'Rangliste: lückenlose Plätze');
  ok((await cmd('board.add', { id: bId, entry: 'Gibtsnicht' })).status === 400, 'Rangliste: unbekannter Eintrag abgewiesen');

  // Webseite
  const webId = (await cmd('graphic.add', { type: 'webpage' })).body.result.id;
  await get(`/api/graphics/${webId}/reload`); await get(`/api/graphics/${webId}/reload`);
  ok(server.project.graphics.find((g) => g.id === webId).data.reloadKey === 2, 'Webseite: neu laden');

  // Kamerarahmen
  const cfId = (await cmd('graphic.add', { type: 'camframe', data: { showBars: true } })).body.result.id;
  const cfd = () => server.project.graphics.find((g) => g.id === cfId).data;
  await get(`/api/graphics/${cfId}/fx?fx=damage`); await cmd('frame.fx', { id: cfId, fx: 'damage', amount: 25 });
  const hp1 = cfd().hp; const fx1 = cfd().fx.id;
  await cmd('frame.fx', { id: cfId, fx: 'heal' });
  ok(hp1 === 65 && cfd().hp === 100 && cfd().fx.kind === 'heal' && cfd().fx.id !== fx1, 'Kamerarahmen: Effekte, Treffer/Heilen ändern Leben');
  ok((await cmd('frame.fx', { id: cfId, fx: 'quatsch' })).status === 400, 'Kamerarahmen: unbekannter Effekt abgewiesen');
  const lay = [{ id: 'a', type: 'border', color: '#ff0000', width: 6 }];
  const ft = await cmd('frame.template.save', { name: 'Mein Rahmen', layers: lay });
  await cmd('frame.template.save', { name: 'mein rahmen', layers: lay.concat([{ id: 'b', type: 'text', text: 'X' }]) });
  const tpls = server.store.config.frameTemplates;
  ok(ft.body.ok && tpls.length === 1 && tpls[0].layers.length === 2, 'Kamerarahmen: eigene Vorlage speichern/überschreiben');
  ok((await cmd('frame.template.save', { name: 'Leer', layers: [] })).status === 400, 'Kamerarahmen: leere Vorlage abgewiesen');
  await cmd('frame.template.delete', { id: tpls[0].id });
  ok(server.store.config.frameTemplates.length === 0, 'Kamerarahmen: Vorlage löschen');

  const lyId = (await cmd('graphic.add', { type: 'lyrics' })).body.result.id;
  await get(`/api/graphics/${lyId}/next`);
  await get(`/api/graphics/${lyId}/next`);
  ok(server.project.graphics.find((g) => g.id === lyId).data.index === 1, 'Songtext weiter (an letzter Folie begrenzt)');

  console.log('Variablen');
  await get('/api/variables/gast?value=Dr.%20Test');
  ok((await get('/api/variables')).body.gast === 'Dr. Test', 'Variable setzen und lesen');
  await get('/api/lists/gaeste/next');
  ok(server.variables().gaeste === 'Gast 2', 'Liste weiterschalten');

  console.log('Medien');
  const png = Buffer.from('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D49444154789C6360000002000154A24F5D0000000049454E44AE426082', 'hex');
  const up = await get('/api/media?name=test%20bild.png', { method: 'PUT', body: png });
  ok(up.body.ok && up.body.kind === 'image', 'Upload');
  const rng = await get('/media/' + encodeURIComponent(up.body.name), { headers: { Range: 'bytes=0-7' } });
  ok(rng.status === 206 && rng.body.length === 8, 'Range-Anfrage (für Video-Seeking)');
  await cmd('graphic.update', { id: lt.id, data: { logo: up.body.name } });

  console.log('QR');
  const qr = await get('/api/qr.svg?text=' + encodeURIComponent('https://example.com'));
  ok(qr.status === 200 && qr.body.toString().startsWith('<svg'), 'QR-Code als SVG');

  console.log('Export / Import');
  const exp = await get('/api/export');
  ok(exp.status === 200 && exp.body[0] === 0x50 && exp.body[1] === 0x4b, `Export als ZIP (${Math.round(exp.body.length / 1024)} KB)`);
  fs.rmSync(path.join(dir, 'media', up.body.name));
  const imp = await get('/api/import?name=Importiert', { method: 'POST', body: exp.body });
  ok(imp.body.ok && imp.body.media === 1, 'Import inkl. Mediendatei');
  ok(server.project.name === 'Importiert' && server.project.graphics.length === list.length + 9, 'Importiertes Projekt ist aktiv und vollständig');
  ok(fs.existsSync(path.join(dir, 'media', up.body.name)), 'Mediendatei wiederhergestellt');

  if (typeof WebSocket === 'function') {
    console.log('WebSocket');
    const wsUrl = base.replace('http', 'ws') + '/ws';
    const open = (role) => new Promise((res, rej) => { const w = new WebSocket(`${wsUrl}?role=${role}`); const msgs = []; w.onmessage = (e) => msgs.push(JSON.parse(e.data)); w.onopen = () => res({ w, msgs }); w.onerror = rej; });
    const ctl = await open('control');
    await new Promise((r) => setTimeout(r, 200));
    ok(ctl.msgs.some((m) => m.t === 'state' && m.project), 'Steuerung erhält Status');
    const aud = await open('audience');
    await new Promise((r) => setTimeout(r, 200));
    const send = (c, m) => new Promise((res) => { const id = Math.random(); c.w.addEventListener('message', function f(e) { const x = JSON.parse(e.data); if (x.t === 'res' && x.id === id) { c.w.removeEventListener('message', f); res(x); } }); c.w.send(JSON.stringify(Object.assign({ t: 'cmd', id }, m))); });
    const denied = await send(aud, { cmd: 'graphic.show', args: { id: lt.id } });
    ok(denied.ok === false, 'Publikum darf keine Grafiken steuern');
    await cmd('qa.settings', { moderation: true, blockedWords: 'idiot\nwerbung*', blockedAction: 'moderate' });
    const q = await send(aud, { cmd: 'qa.submit', args: { text: 'Testfrage?', author: 'Tester' } });
    ok(q.ok && q.result.status === 'pending' && server.project.questions.length === 1, 'Frage landet zur Prüfung (Moderation)');
    const flood = await send(aud, { cmd: 'qa.submit', args: { text: 'Noch eine', author: 'Tester' } });
    ok(flood.ok === false, 'Schutz gegen Fluten');
    const q1 = server.project.questions[0];
    await cmd('qa.approve', { id: q1.id });
    ok(q1.status === 'live', 'Freigeben');
    const lk = await send(aud, { cmd: 'qa.like', args: { id: q1.id, voter: 'gefälscht' } });
    ok(lk.ok && q1.likes === 1 && q1.likedBy[0] !== 'gefälscht', 'Like zählt mit Geräte-Kennung (nicht frei wählbar)');
    await cmd('qa.settings', { moderation: false });
    const aud2 = await open('audience');
    const q2 = await send(aud2, { cmd: 'qa.submit', args: { text: 'Du 1d10t, kauft Werbungsprodukte', author: 'Troll' } });
    const troll = server.project.questions.find((x) => x.author === 'Troll');
    ok(q2.ok && troll.status === 'pending' && troll.flagged.length === 2, 'Sperrwörter halten Frage trotz abgeschalteter Moderation zurück');
    await cmd('qa.settings', { blockedAction: 'censor' });
    const aud3 = await open('audience');
    await send(aud3, { cmd: 'qa.submit', args: { text: 'Ein Idiot war hier', author: 'X' } });
    ok(server.project.questions.some((x) => x.text === 'Ein ***** war hier' && x.status === 'live'), 'Sperrwörter zensieren');
    await cmd('qa.approveAll');
    ok(troll.status === 'pending', '„Alle freigeben“ lässt Sperrwort-Treffer stehen');
    await cmd('qa.active', { id: q1.id });
    ok(q1.active, 'Frage aktiv markieren');
    const nx = (await cmd('qa.activeNext')).body.result;
    ok(q1.resolved && !q1.active && nx.id && server.project.questions.find((x) => x.id === nx.id).active, 'Nächste Frage: alte gelöst, neue aktiv');
    const pollId = (await cmd('poll.create', { question: 'Test?', options: ['A', 'B'] })).body.result.id;
    await cmd('poll.update', { id: pollId, open: true });
    const poll = server.project.polls.find((p) => p.id === pollId);
    const v = await send(aud, { cmd: 'poll.vote', args: { pollId, optionId: poll.options[0].id } });
    ok(v.ok && poll.options[0].votes === 1, 'Abstimmen');
    const wc = (await cmd('poll.create', { question: 'Wort?', type: 'wordcloud' })).body.result.id;
    await cmd('poll.update', { id: wc, open: true });
    await new Promise((r) => setTimeout(r, 300));
    await send(aud, { cmd: 'poll.vote', args: { pollId: wc, words: ['Super', 'Idiot'] } });
    const wcp = server.project.polls.find((p) => p.id === wc);
    ok(Object.keys(wcp.words).length === 1 && wcp.words.super.count === 1, 'Wortwolke filtert Sperrwörter');
    const rt = (await cmd('poll.create', { question: 'Note?', type: 'rating' })).body.result.id;
    await cmd('poll.update', { id: rt, open: true });
    await new Promise((r) => setTimeout(r, 300));
    await send(aud2, { cmd: 'poll.vote', args: { pollId: rt, value: 4 } });
    ok(server.project.polls.find((p) => p.id === rt).ratings[3] === 1, 'Bewertung');
    const r = await send(ctl, { cmd: 'qa.show', args: { id: q1.id } });
    ok(r.ok && server.project.graphics.find((g) => g.id === r.result.graphicId).live && q1.active, 'Frage einzeln auf Sendung');
    // Rate-Limit beim Liken: höchstens 3 Statuswechsel pro Frage und Gerät
    const lq = server.project.questions.find((x) => x.status === 'live');
    lq.likedBy = []; lq.likeOps = {}; lq.likes = 0;
    const likeAs = (voter) => { try { return server.exec('qa.like', { id: lq.id, voter }); } catch (e) { return { err: e.message, code: e.code }; } };
    const r1 = likeAs('geraet-a'), r2 = likeAs('geraet-a'), r3 = likeAs('geraet-a'), r4 = likeAs('geraet-a');
    ok(r1.liked === true && r2.liked === false && r3.liked === true && r3.left === 0 && r4.err && /nicht mehr ändern/.test(r4.err) && lq.likes === 1, 'Like: nach 3 Wechseln gesperrt, Stand bleibt (geliked)');
    ok(likeAs('geraet-b').liked === true && lq.likes === 2, 'Like: anderes Gerät ist nicht betroffen');
    const ps = server.audience.personalState ? server.audience.personalState('geraet-a') : null;
    ok(!ps || (ps.locked.includes(lq.id) && !server.audience.personalState('geraet-b').locked.includes(lq.id)), 'Gesperrte Frage wird dem Gerät gemeldet');
    ok(!JSON.stringify(server.audience.publicState()).includes('likeOps') && !JSON.stringify(server.audience.publicState()).includes('geraet-a'), 'Zähler und Kennungen bleiben intern');
    server.exec('qa.resetLikes', {});
    ok(likeAs('geraet-a').liked === true, 'Likes zurücksetzen hebt auch die Sperre auf');

    // Sammelaktionen und Komplett-Reset
    const qids = server.project.questions.filter((x) => x.status === 'live').map((x) => x.id).slice(0, 2);
    const bk = await cmd('qa.bulk', { ids: qids, action: 'reject' });
    ok(bk.body.result.count === qids.length && qids.every((id) => server.project.questions.find((x) => x.id === id).status === 'rejected'), 'Sammelaktion: mehrere Fragen ablehnen');
    await cmd('qa.bulk', { ids: qids, action: 'approve' });
    ok(qids.every((id) => { const x = server.project.questions.find((y) => y.id === id); return x.status === 'live' && !x.resolved; }), 'Sammelaktion: wieder freigeben');
    const before = server.project.questions.length;
    await cmd('qa.bulk', { ids: [qids[0]], action: 'delete' });
    ok(server.project.questions.length === before - 1, 'Sammelaktion: löschen');
    ok((await cmd('qa.bulk', { ids: [], action: 'resolve' })).status === 400 && (await cmd('qa.bulk', { ids: [qids[1]], action: 'quatsch' })).status === 400, 'Sammelaktion: leere Auswahl / unbekannte Aktion abgewiesen');
    await cmd('qa.clear', { scope: 'all' });
    ok(server.project.questions.length === 0, 'Alle Fragen löschen (Q&A zurücksetzen)');
    aud2.w.close(); aud3.w.close();
    ctl.w.close(); aud.w.close();
  } else console.log('  (WebSocket-Test übersprungen – Node 22 oder neuer nötig)');

  server.exec('theme.update', { theme: { primary: '#009982' } });
  const tid = server.exec('theme.template.save', { name: 'Test-Vorlage' }).id || (server.store.config.themeTemplates[0] || {}).id;
  server.exec('theme.preset', { preset: 'neon' });
  server.exec('theme.template.apply', { id: tid });
  ok(server.project.theme.primary === '#009982' && server._statePayload().info.themeTemplates.length === 1, 'Eigene Theme-Vorlage speichern und anwenden');
  server.exec('theme.template.delete', { id: tid });
  ok(!server.store.config.themeTemplates.length, 'Theme-Vorlage löschen');
  const mdx = await get('/api/qa/export.md?scope=all');
  const mdt = mdx.body.toString();
  ok(mdx.status === 200 && /^# Alle Fragen/m.test(mdt) && /## Offen/.test(mdt) && /## Gelöst/.test(mdt) && /## Abgelehnt/.test(mdt), 'Q&A-Export als Markdown (alle Status)');
  ok((await get('/api/qa/export.html?scope=open&print=1')).body.toString().includes('Als PDF sichern'), 'Q&A-Druckansicht für PDF im Browser');
  ok((await get('/api/qa/export.pdf')).status === 501, 'PDF ohne Desktop-App → Hinweis auf Druckansicht');
  ok((await get('/api/cmd', { method: 'POST' })).status === 400, '/api/cmd ohne Befehl → 400 statt Absturz');
  server.exec('audio.out', { output: '2', deviceId: 'abc', label: 'USB Audio' });
  ok(server.audioOut().output === '2' && server.audioOut().label === 'USB Audio' && server._statePayload().info.audioOut.deviceId === 'abc', 'Ton-Ausgabe: Ausgang und Gerät gespeichert');

  // Öffentlicher Port nur für die Publikumsseite
  server.store.config.audiencePort = 47000 + Math.floor(Math.random() * 2000);
  await server._startPublic();
  const pub = `http://127.0.0.1:${server.store.config.audiencePort}`;
  const pst = async (u) => (await fetch(pub + u)).status;
  ok(server.pubStatus === 'läuft' && (await (await fetch(pub + '/')).text()).includes('id="ask"'), 'Öffentlicher Port zeigt die Publikumsseite');
  ok(await pst('/control') === 404 && await pst('/api/state') === 404 && await pst('/api/graphics') === 404 && await pst('/output/1') === 404, 'Öffentlicher Port sperrt Steuerung, API und Ausgänge');
  const dt = (await get('/api/audience-test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: pub }) })).body;
  ok(dt.ok && dt.steps.some((x) => x.label === 'Live-Verbindung' && x.ok), 'Domain-Test: Seite, Eingabemaske und WebSocket erreichbar');
  const dt2 = (await get('/api/audience-test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://gibt-es-nicht.invalid' }) })).body;
  ok(!dt2.ok && dt2.steps[0].label === 'DNS', 'Domain-Test erkennt nicht auflösbare Domain');
  server.exec('audience.access', { publicUrl: 'fragen.example.org' });
  ok(server._audienceUrl() === 'https://fragen.example.org', 'Eigene Domain wird für QR-Codes verwendet');

  // Bühnenmonitor-Webseite: nur lesen
  const sp = 49000 + Math.floor(Math.random() * 900);
  server.exec('stage.access', { port: sp });
  for (let i = 0; i < 40 && !(server.stageHttp && server.stageHttp.address() && server.stageHttp.address().port === sp); i++) await new Promise((r) => setTimeout(r, 50));
  const stg = `http://127.0.0.1:${sp}`;
  const now0 = Date.now();
  server.project.questions = [
    { id: 's1', text: 'Freigegeben A', author: 'Ann', likes: 2, likedBy: [], ts: now0 - 5000, status: 'live', resolved: false, active: false },
    { id: 's2', text: 'Freigegeben B', author: 'Ben', likes: 7, likedBy: [], ts: now0 - 4000, status: 'live', resolved: false, active: true },
    { id: 's3', text: 'Wartet', author: 'X', likes: 0, likedBy: [], ts: now0, status: 'pending', resolved: false, active: false },
    { id: 's4', text: 'Abgelehnt', author: 'Y', likes: 0, likedBy: [], ts: now0, status: 'rejected', resolved: false, active: false },
    { id: 's5', text: 'Gelöst', author: 'Z', likes: 9, likedBy: [], ts: now0, status: 'live', resolved: true, active: false }];
  server.changed();
  ok(server.stageStatus === 'läuft' && (await (await fetch(stg + '/')).text()).includes('id="stage"'), 'Bühnenmonitor-Port zeigt die Bühnenmonitor-Seite');
  const ic = await fetch(stg + '/icon.svg'), fav = await fetch(stg + '/favicon.ico');
  ok(ic.status === 200 && /svg/.test(ic.headers.get('content-type')) && fav.status === 200 && /png/.test(fav.headers.get('content-type')) && (await (await fetch(stg + '/')).text()).includes('rel="icon" href="/icon.svg"'), 'Bühnenmonitor hat eigenes Icon (SVG, PNG, Favicon)');
  const stD = await (await fetch(stg + '/api/state')).json();
  ok(stD.active && stD.active.id === 's2' && stD.list.map((x) => x.id).join() === 's1' && stD.total === 2, 'Bühnenmonitor: nur freigegebene, offene Fragen (keine wartenden/abgelehnten/gelösten)');
  const stst = async (u, o) => (await fetch(stg + u, o)).status;
  ok(await stst('/ws') === 404 && await stst('/api/cmd', { method: 'POST', body: '{"cmd":"qa.like","args":{"id":"s1"}}' }) === 405 && await stst('/audience') === 404 && await stst('/control') === 404 && await stst('/output/1') === 404,
    'Bühnenmonitor-Port: kein WebSocket, keine Befehle, keine Publikumsseite/Steuerung');
  // Live-Updates per Server-Sent Events
  const ctl = new AbortController();
  const rs = await fetch(stg + '/api/stream', { signal: ctl.signal });
  const rd = rs.body.getReader(); let buf = '';
  const readUntil = async (re) => { const t0 = Date.now(); while (!re.test(buf) && Date.now() - t0 < 3000) { const { value } = await rd.read(); buf += Buffer.from(value).toString(); } return re.test(buf); };
  ok(await readUntil(/Freigegeben A/), 'Live-Stream liefert sofort die Fragen');
  server.project.questions.push({ id: 's6', text: 'Ganz neue Frage', author: 'Neu', likes: 0, likedBy: [], ts: Date.now(), status: 'live', resolved: false, active: false });
  server.changed();
  ok(await readUntil(/Ganz neue Frage/), 'Neue Frage kommt live auf dem Bühnenmonitor an');
  ctl.abort();
  server.exec('stage.view', { view: { showAuthor: false, showLikes: false, sort: 'new', max: 1 } });
  const sd2 = await (await fetch(stg + '/api/state')).json();
  ok(sd2.list.length === 1 && sd2.list[0].id === 's6' && sd2.list[0].author === '' && sd2.list[0].likes === null && sd2.more === 1, 'Bühnenmonitor-Einstellungen: Reihenfolge, Anzahl, ohne Namen/Likes');
  server.exec('stage.access', { key: 'geheim1' });
  ok(await stst('/api/state') === 403 && await stst('/api/state?key=geheim1') === 200 && server._stageUrl().endsWith('?key=geheim1'), 'Zugangsschlüssel schützt die Fragen, Link enthält den Schlüssel');
  let portErr = ''; try { server.exec('stage.access', { port: server.store.config.audiencePort }); } catch (e) { portErr = e.message; }
  ok(/eigenen Port/.test(portErr), 'Bühnenmonitor braucht eigenen Port');
  server.exec('stage.access', { port: 0, key: '' });
  for (let i = 0; i < 40 && server.stageStatus !== 'aus'; i++) await new Promise((r) => setTimeout(r, 50));
  ok(server.stageStatus === 'aus', 'Bühnenmonitor-Port abschaltbar');

  // Installierte Schriften
  for (let i = 0; i < 50 && !server.sysFonts.ready; i++) await new Promise((r) => setTimeout(r, 100));
  const sf = (await get('/api/system-fonts')).body;
  ok(sf.ready && Array.isArray(sf.families), `Schriftsuche: ${sf.families.length} installierte Familien`);
  if (sf.families.length) {
    const fam = sf.families[0].family;
    server.exec('theme.update', { theme: { headingFont: `"${fam}", sans-serif` } });
    const css = (await get('/api/fonts.css')).body.toString();
    ok(css.includes(`font-family:"${fam}"`), `Verwendete Systemschrift „${fam}“ steht in fonts.css`);
  }
  ok((await get('/api/sysfont/999999.ttf')).status === 404, 'Nur gescannte Schriftdateien werden ausgeliefert');

  await server.stop();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

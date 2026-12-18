/* Provera razmene sa serverom: node --test test/server.test.js

   Server je ovde zamenjen malim u memoriji, sa istim pravilima kao u
   server/shema.sql: noviji zapis pobedjuje, svaki upis dobija redni broj, a
   trener ne dodaje decu i ne menja im ime. */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

function napraviServer() {
  const s = {
    redni: 0, igrac: {}, testiranje: {}, poziva: [], mreza: true,
    nalozi: { 'v@x': { uloga: 'vlasnik', ime: 'Vlasnik' }, 't@x': { uloga: 'trener', ime: 'Trener' }, 'n@x': null },
    klubId: 'k1', dozvole: {}, broj: 0, pre: null, papiri: {}
  };
  function dozvola(mejl) {
    const n = ++s.broj;
    s.dozvole['p' + n] = mejl;
    s.dozvole['o' + n] = mejl;
    return { access_token: 'p' + n, refresh_token: 'o' + n, expires_in: 3600 };
  }
  function upisi(tabela, z, uloga) {
    const stari = s[tabela][z.id];
    const podaci = JSON.parse(JSON.stringify(z.podaci));
    if (tabela === 'igrac' && uloga === 'trener') {
      if (!stari) throw new Error('novo dete dodaje vlasnik evidencije');
      podaci.ime = stari.podaci.ime;
    }
    if (stari && !(z.izmenjen > stari.izmenjen)) return;
    if (stari && stari.podaci.obrisan && !stari.podaci.ime && tabela === 'igrac') return;
    s[tabela][z.id] = { redni: ++s.redni, izmenjen: z.izmenjen, podaci: podaci };
  }
  s.upisi = upisi;
  s.fetch = async function (url, o) {
    if (!s.mreza) throw new TypeError('Failed to fetch');
    const put = url.replace(/^https:\/\/[^/]+/, '');
    const telo = JSON.parse(o.body);
    s.poziva.push(put);
    assert.strictEqual(o.method, 'POST', 'GET bi završio u kešu service worker-a');
    const odgovor = (status, sadrzaj) => ({ status, ok: status < 300, text: async () => JSON.stringify(sadrzaj) });
    if (put.startsWith('/auth/v1/token?grant_type=password')) {
      if (telo.password !== 'tacna' || !(telo.email in s.nalozi)) return odgovor(400, { msg: 'Invalid login credentials' });
      return odgovor(200, dozvola(telo.email));
    }
    if (put.startsWith('/auth/v1/token?grant_type=refresh_token')) {
      const mejl = s.dozvole[telo.refresh_token];
      if (!mejl) return odgovor(400, { msg: 'Invalid Refresh Token' });
      return odgovor(200, dozvola(mejl));
    }
    if (put.startsWith('/auth/v1/logout')) return odgovor(204, null);
    const mejl = s.dozvole[(o.headers.Authorization || '').replace('Bearer ', '')];
    if (!mejl) return odgovor(401, { message: 'JWT expired' });
    const n = s.nalozi[mejl];
    if (s.pre) { const f = s.pre; s.pre = null; await f(put); }
    if (put.endsWith('sinh_povuci')) {
      const sve = ['igrac', 'testiranje'].flatMap((t) => Object.values(s[t]).map((z) => ({ t, z })))
        .filter((x) => x.z.redni > telo.od).sort((a, b) => a.z.redni - b.z.redni);
      const deo = sve.slice(0, 3);
      return odgovor(200, {
        nalog: n ? { ime: n.ime, uloga: n.uloga, klub: 'Proba', klubId: s.klubId } : null,
        zapisi: n ? deo.map((x) => ({ tabela: x.t, podaci: x.z.podaci })) : [],
        redni: deo.length ? deo[deo.length - 1].z.redni : telo.od,
        imaJos: deo.length === 3
      });
    }
    if (put.endsWith('sinh_upisi')) {
      try { telo.zapisi.forEach((z) => upisi(telo.tabela, z, n.uloga)); } catch (e) { return odgovor(400, { message: e.message }); }
      return odgovor(200, telo.zapisi.length);
    }
    if (put.endsWith('sinh_papiri')) {
      return odgovor(200, Object.keys(s.igrac).filter((id) => !s.igrac[id].podaci.obrisan).sort()
        .map((id) => Object.assign({ id, saglasnosti: {} }, s.papiri[id])));
    }
    if (put.endsWith('upisi_papir')) {
      if (n.uloga !== 'vlasnik') return odgovor(400, { message: 'papire upisuje samo vlasnik evidencije' });
      if (!s.igrac[telo.dete]) return odgovor(400, { message: 'deteta nema u evidenciji' });
      s.papiri[telo.dete] = { roditelj: telo.papir.roditelj, smeSlika: telo.papir.saglasnosti.slike === true };
      return odgovor(204, null);
    }
    if (put.endsWith('zaboravi_dete')) {
      const sad = new Date().toISOString();
      s.igrac[telo.dete] = { redni: ++s.redni, izmenjen: sad, podaci: { id: telo.dete, obrisan: true, izmenjen: sad } };
      delete s.papiri[telo.dete];
      return odgovor(204, null);
    }
    if (put.endsWith('uvezi_spisak')) {
      if (n.uloga !== 'vlasnik') return odgovor(400, { message: 'spisak uvozi samo vlasnik evidencije' });
      let novih = 0, postojecih = 0;
      telo.spisak.forEach((r) => {
        const ima = Object.values(s.igrac).find((z) => z.podaci.ime === r.ime);
        if (ima) { postojecih++; return; }
        const id = 'u' + (++s.broj), sad = new Date().toISOString();
        upisi('igrac', { id, izmenjen: sad, podaci: { id, ime: r.ime, grupa: r.grupa, datumRodjenja: r.datumRodjenja, izmenjen: sad } }, 'vlasnik');
        s.papiri[id] = { roditelj: { ime: r.roditelj, telefon: r.telefon }, link: { poslat: null, otvoren: null, popunjen: null } };
        novih++;
      });
      return odgovor(200, { novih, postojecih, roditelja: novih });
    }
    if (put.endsWith('linkovi') || put.endsWith('knjiga_clanova')) {
      if (n.uloga !== 'vlasnik') return odgovor(400, { message: 'vidi samo vlasnik evidencije' });
      return odgovor(200, put.endsWith('linkovi')
        ? [{ roditelj: 'r1', ime: 'Mama', telefon: '064', deca: ['A'], kljuc: 'TAJNI-KLJUC-0123456789abcdefghij' }]
        : [{ ime: 'A', prebivaliste: 'Tajna adresa 1' }]);
    }
    return odgovor(404, { message: 'nema' });
  };
  return s;
}

function napraviTelefon(server, memorija) {
  memorija = memorija || {};
  const w = {
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(memorija, k) ? memorija[k] : null),
      setItem(k, v) { memorija[k] = String(v); },
      removeItem(k) { delete memorija[k]; }
    },
    alert() {}, memorija, setTimeout, clearTimeout, AbortController,
    fetch: (u, o) => server.fetch(u, o)
  };
  global.window = w;
  ['protocol.js', 'testovi.js', 'data.js', 'server.js'].forEach((d) => {
    const put = path.join(__dirname, '..', 'js', d);
    delete require.cache[require.resolve(put)];
    require(put);
  });
  w.DB.load();
  return w;
}

async function prijavljen(server, mejl) {
  const w = napraviTelefon(server);
  await w.Server.prijavi(mejl, 'tacna');
  return w;
}

const testiranje = (p, jos) => Object.assign({
  vrsta: 'beep', naziv: 'Beep', datum: '2026-12-01T10:00:00.000Z',
  rezultati: [{ igracId: p.id, ime: p.ime, ukupnoDeonica: 40 }]
}, jos);

test('dete i testiranje sa jednog telefona stignu na drugi', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'Šoškić Đorđe', grupa: 'pioniri' });
  await a.Server.uskladi();
  await b.Server.uskladi();
  assert.strictEqual(b.DB.igrac(p.id).ime, 'Šoškić Đorđe');
  b.DB.sacuvajTest(testiranje(p));
  assert.strictEqual(b.Server.stanje().ceka, 1);
  await b.Server.uskladi();
  assert.strictEqual(b.Server.stanje().ceka, 0);
  await a.Server.uskladi();
  assert.strictEqual(a.DB.rezultatiIgraca(p.id).length, 1);
});

test('testiranje bez mreže, poslato danima kasnije, stiže i onome ko se u međuvremenu povezao', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.uskladi(); await b.Server.uskladi();

  s.mreza = false;
  b.DB.sacuvajTest(testiranje(p, { naziv: 'Bez mreže' }));
  await assert.rejects(b.Server.uskladi(), /Nema veze/);
  assert.strictEqual(b.DB.testovi().length, 1, 'na telefonu je sačuvano');

  s.mreza = true;
  await new Promise((r) => setTimeout(r, 5));
  a.DB.izmeniIgraca(p.id, { broj: '4' });
  await a.Server.uskladi();
  await b.Server.uskladi();
  await a.Server.uskladi();
  assert.strictEqual(a.DB.testovi()[0].naziv, 'Bez mreže');
  assert.strictEqual(b.DB.igrac(p.id).broj, '4');
});

test('ime koje trener promeni na svom telefonu vraća se na ono iz evidencije', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'Tačno Ime', grupa: 'pioniri' });
  await a.Server.uskladi(); await b.Server.uskladi();
  b.DB.izmeniIgraca(p.id, { ime: 'Pogrešno', grupa: 'kadeti' });
  await b.Server.uskladi();
  assert.deepStrictEqual([b.DB.igrac(p.id).ime, b.DB.igrac(p.id).grupa], ['Tačno Ime', 'kadeti']);
  assert.ok(b.Server.trenerski());
});

test('dete koje je trener ranije upisao ostaje na telefonu i ne koči slanje testova', async () => {
  const s = napraviServer();
  const b = await prijavljen(s, 't@x');
  await b.Server.uskladi();
  const p = b.DB.dodajIgraca({ ime: 'Samo ovde' });
  b.DB.sacuvajTest(testiranje(p));
  await b.Server.uskladi();
  const st = b.Server.stanje();
  assert.deepStrictEqual([st.samoOvde, st.ceka, st.greska], [1, 0, '']);
  assert.strictEqual(Object.keys(s.igrac).length, 0);
  assert.strictEqual(Object.keys(s.testiranje).length, 1);
});

test('dete obrisano na zahtev roditelja nestaje i sa telefona koji ga je kasnije menjao', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'Obrisano' });
  await a.Server.uskladi(); await b.Server.uskladi();
  s.igrac[p.id] = { redni: ++s.redni, izmenjen: new Date().toISOString(), podaci: { id: p.id, obrisan: true, izmenjen: new Date().toISOString() } };
  await new Promise((r) => setTimeout(r, 5));
  b.DB.izmeniIgraca(p.id, { broj: '9' });
  await b.Server.uskladi();
  assert.ok(!b.memorija['beeptest.v1'].includes('Obrisano'));
  await a.Server.uskladi();
  assert.ok(!a.memorija['beeptest.v1'].includes('Obrisano'));
});

test('izmena napravljena dok slanje traje ide sledeći put', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  const p = a.DB.dodajIgraca({ ime: 'A', broj: '1' });
  let menjano = false;
  const pravi = s.fetch;
  s.fetch = async (u, o) => {
    const r = await pravi(u, o);
    if (u.endsWith('sinh_upisi') && !menjano) { menjano = true; a.DB.izmeniIgraca(p.id, { broj: '2' }); }
    return r;
  };
  await a.Server.uskladi();
  assert.strictEqual(a.DB.igrac(p.id).broj, '2', 'povlačenje ne gazi noviju izmenu');
  assert.strictEqual(a.Server.stanje().ceka, 1);
  await a.Server.uskladi();
  assert.strictEqual(s.igrac[p.id].podaci.broj, '2');
});

test('izmena posle zapisa sa telefona kome sat žuri ipak pobeđuje', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  s.upisi('igrac', { id: 'z', izmenjen: '2099-01-01T00:00:00.000Z', podaci: { id: 'z', ime: 'Z', broj: '1', izmenjen: '2099-01-01T00:00:00.000Z' } }, 'vlasnik');
  await a.Server.uskladi();
  a.DB.izmeniIgraca('z', { broj: '2' });
  await a.Server.uskladi();
  assert.strictEqual(s.igrac.z.podaci.broj, '2');
});

test('istekla dozvola se obnovi sama, a opozvana traži prijavu i ne briše ništa', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.uskladi();

  delete s.dozvole.p1;                          // server više ne priznaje staru
  await a.Server.uskladi();
  assert.ok(a.Server.stanje().prijavljen);

  s.dozvole = {};
  await assert.rejects(a.Server.uskladi(), /istekla/);
  const st = a.Server.stanje();
  assert.deepStrictEqual([st.prijavljen, st.istekla], [false, true]);
  assert.strictEqual(a.DB.igraci().length, 1);
  const ponovo = napraviTelefon(s, a.memorija);
  assert.ok(ponovo.Server.stanje().istekla, 'pamti se i kad se aplikacija zatvori');
});

test('pad mreže pri obnovi dozvole ne odjavljuje trenera', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  const n = JSON.parse(a.memorija['beeptest.nalog.v1']);
  n.istice = 0;
  a.memorija['beeptest.nalog.v1'] = JSON.stringify(n);
  const b = napraviTelefon(s, a.memorija);
  s.mreza = false;
  await assert.rejects(b.Server.uskladi(), /Nema veze/);
  assert.ok(b.Server.stanje().prijavljen);
  s.mreza = true;
  await b.Server.uskladi();
  assert.strictEqual(b.Server.stanje().greska, '');
});

test('posle pražnjenja telefona evidencija se povuče iz početka', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  for (let i = 0; i < 7; i++) a.DB.dodajIgraca({ ime: 'Dete ' + i });
  await a.Server.uskladi();
  a.DB.uvoz(JSON.stringify({ igraci: [], testovi: [] }), false);
  a.Server.zaboraviRazmenu();
  await a.Server.uskladi();
  assert.strictEqual(a.DB.igraci().length, 7);
  assert.strictEqual(Object.keys(s.igrac).length, 7);
});

test('pražnjenje usred razmene ne ostavlja telefon trajno praznim', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.uskladi();
  s.pre = async () => {
    a.DB.uvoz(JSON.stringify({ igraci: [], testovi: [] }), false);
    a.Server.zaboraviRazmenu();
  };
  await assert.rejects(a.Server.uskladi());
  await a.Server.uskladi();
  assert.strictEqual(a.DB.igraci().length, 1);
});

test('evidencija drugog kluba se ne meša', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.uskladi();
  const drugi = napraviServer();
  drugi.klubId = 'k2';
  const b = napraviTelefon(drugi, a.memorija);
  await b.Server.prijavi('v@x', 'tacna');
  await assert.rejects(b.Server.uskladi(), /drugog kluba/);
  assert.strictEqual(Object.keys(drugi.igrac).length, 0);
});

test('nalog bez kluba i pogrešna lozinka kažu šta nije u redu', async () => {
  const s = napraviServer();
  const w = napraviTelefon(s);
  await assert.rejects(w.Server.prijavi('v@x', 'kriva'), /nisu tačni/);
  assert.strictEqual(w.Server.stanje().prijavljen, false);
  const n = await prijavljen(s, 'n@x');
  await assert.rejects(n.Server.uskladi(), /nije upisan u klub/);
});

test('ko nije prijavljen ne šalje ništa', async () => {
  const s = napraviServer();
  const w = napraviTelefon(s);
  w.DB.dodajIgraca({ ime: 'A' });
  await assert.rejects(w.Server.uskladi());
  assert.strictEqual(s.poziva.length, 0);
});

test('izmerena visina se vodi kao izmena kartona', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.uskladi(); await b.Server.uskladi();
  await new Promise((r) => setTimeout(r, 5));
  b.DB.sacuvajTest({ vrsta: 'mere', datum: '2026-12-01T10:00:00.000Z', rezultati: [{ igracId: p.id, ime: 'A', vrednosti: { visina: 151 } }] });
  await b.Server.uskladi(); await a.Server.uskladi();
  assert.strictEqual(a.DB.igrac(p.id).visina, '151');
});

const papir = { roditelj: { ime: 'Mama', telefon: '064' }, saglasnosti: { slike: true } };

test('papiri koje upiše vlasnik stignu treneru i ostanu mu i bez mreže', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.upisiPapir(p.id, papir);
  assert.strictEqual(a.Server.papir(p.id).smeSlika, true, 'dete upisano malopre prvo stigne u bazu');
  assert.ok(await b.Server.uskladi() > 0, 'novi papiri se broje kao nešto što treba prikazati');
  s.mreza = false;
  const bezMreze = napraviTelefon(s, b.memorija);
  assert.strictEqual(bezMreze.Server.papir(p.id).roditelj.ime, 'Mama');
  s.mreza = true;
  assert.strictEqual(await b.Server.uskladi(), 0, 'isti papiri nisu novost');
});

test('papir za dete dodato dok je razmena trajala', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  await a.Server.uskladi();
  let p = null;
  const pravi = s.fetch;
  let upis = null;
  s.fetch = async (u, o) => {
    if (u.endsWith('sinh_papiri') && !p) { p = a.DB.dodajIgraca({ ime: 'Novo' }); upis = a.Server.upisiPapir(p.id, papir); }
    return pravi(u, o);
  };
  await a.Server.uskladi();
  await upis;
  assert.strictEqual(s.papiri[p.id].smeSlika, true);
});

test('odbijen papir javlja razlog, a razmena posle toga radi', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.uskladi(); await b.Server.uskladi();
  await assert.rejects(b.Server.upisiPapir(p.id, papir), /samo vlasnik/);
  await b.Server.uskladi();
  assert.strictEqual(b.Server.stanje().greska, '');
});

test('brisanje deteta odnosi i papire, sa svih telefona', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const p = a.DB.dodajIgraca({ ime: 'Za brisanje' });
  await a.Server.upisiPapir(p.id, papir);
  await b.Server.uskladi();
  await a.Server.zaboraviDete(p.id);
  await b.Server.uskladi();
  [a, b].forEach((t) => {
    const sve = JSON.stringify(t.memorija);
    assert.ok(!sve.includes('Za brisanje') && !sve.includes('Mama'), sve);
  });
});

test('pražnjenje telefona briše i papire', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x');
  const p = a.DB.dodajIgraca({ ime: 'A' });
  await a.Server.upisiPapir(p.id, papir);
  a.Server.odjavi();
  a.Server.zaboraviRazmenu();
  assert.strictEqual(a.Server.papir(p.id), null);
  assert.ok(!a.memorija['beeptest.papiri.v1']);
});

test('uvoz spiska: deca stižu na telefon vlasnika i trenera, sa roditeljem u papirima', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  const vec = a.DB.dodajIgraca({ ime: 'Već Na Telefonu' });
  const o = await a.Server.uveziSpisak([
    { ime: 'Već Na Telefonu', datumRodjenja: '', grupa: '', roditelj: 'Tata', telefon: '065' },
    { ime: 'Novo Dete', datumRodjenja: '2015-03-02', grupa: 'pioniri', roditelj: 'Mama', telefon: '064' }
  ]);
  assert.deepStrictEqual([o.novih, o.postojecih], [1, 1], 'dete sa telefona prvo stigne u bazu, pa se ne duplira');
  assert.ok(a.DB.igraci().some((p) => p.ime === 'Novo Dete'), 'uvezeno dete je odmah na telefonu vlasnika');
  assert.ok(a.DB.igrac(vec.id));
  const novo = a.DB.igraci().filter((p) => p.ime === 'Novo Dete')[0];
  assert.strictEqual(a.Server.papir(novo.id).roditelj.ime, 'Mama');
  await b.Server.uskladi();
  assert.strictEqual(b.DB.igrac(novo.id).grupa, 'pioniri');
  await assert.rejects(b.Server.uveziSpisak([{ ime: 'X' }]), /samo vlasnik/);
});

test('linkovi i knjiga članova se ne pamte na telefonu', async () => {
  const s = napraviServer();
  const a = await prijavljen(s, 'v@x'), b = await prijavljen(s, 't@x');
  assert.strictEqual((await a.Server.linkovi())[0].kljuc, 'TAJNI-KLJUC-0123456789abcdefghij');
  assert.strictEqual((await a.Server.knjiga())[0].prebivaliste, 'Tajna adresa 1');
  await a.Server.uskladi();
  const sve = JSON.stringify(a.memorija);
  assert.ok(!sve.includes('TAJNI-KLJUC') && !sve.includes('Tajna adresa'), 'ključ linka i adresa ne ostaju u memoriji telefona');
  await assert.rejects(b.Server.linkovi(), /samo vlasnik/);
  await assert.rejects(b.Server.knjiga(), /samo vlasnik/);
});

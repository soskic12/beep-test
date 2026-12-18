/* Zajednicka evidencija kluba: prijava i razmena sa serverom (Supabase).

   Telefon ostaje gazda: sve se upisuje u njega i radi bez mreze, a server je
   mesto gde se telefoni sretnu. Ko nije prijavljen, za njega se nista ne menja.

   Adresa i javni kljuc smeju da stoje u kodu - sami ne otvaraju nista, jer
   pravila u bazi (server/shema.sql) traze prijavu. Tajni kljuc ovde ne sme. */
(function (global) {
  'use strict';

  var ADRESA = 'https://vhhqdfrnnlahouikekus.supabase.co';
  var KLJUC = 'sb_publishable_G7wWEHgb5sayNKSdW0ygYA_5LBavu8o';

  var NALOG_KEY = 'beeptest.nalog.v1';
  var SINH_KEY = 'beeptest.sinh.v1';
  var PAPIRI_KEY = 'beeptest.papiri.v1';
  var ODJEDNOM = 100;       // zapisa u jednom slanju
  var STRPLJENJE = 20000;   // ms, posle toga se smatra da mreze nema

  var nalog = null;         // { pristup, osvezenje, istice, mejl }
  var sinh = null;          // dokle je stiglo i sta server vec ima
  var papiri = {};          // oznaka deteta -> roditelj, saglasnosti, lekarski
  var uToku = null;         // obecanje razmene koja traje
  var greska = '';
  var nemaMreze = false;
  var javi = null;

  /* ---------- pamcenje ---------- */

  function citaj(kljuc) {
    try { return JSON.parse(global.localStorage.getItem(kljuc)); } catch (e) { return null; }
  }

  function pisi(kljuc, sta) {
    try {
      if (sta == null) global.localStorage.removeItem(kljuc);
      else global.localStorage.setItem(kljuc, JSON.stringify(sta));
    } catch (e) { /* ostaje u memoriji do zatvaranja */ }
  }

  function praznaSinh() {
    return {
      klubId: '', klub: '', ime: '', uloga: '', poslednja: '', istekla: false,
      redni: 0,
      /* oznaka zapisa -> vreme izmene koje server ima. Sta se razlikuje, ceka
         slanje. Ne oslanja se na sat telefona, koji ume da skoci. */
      znano: { igrac: {}, testiranje: {} }
    };
  }

  function ucitaj() {
    nalog = citaj(NALOG_KEY);
    sinh = citaj(SINH_KEY) || praznaSinh();
    papiri = citaj(PAPIRI_KEY) || {};
  }

  function obavesti(primljeno) { if (javi) javi(primljeno || 0); }

  /* ---------- zahtevi ---------- */

  function Greska(tekst, vrsta) {
    var e = new Error(tekst);
    e.vrsta = vrsta || '';
    return e;
  }

  /* Sve ide kao POST: service worker pamti GET odgovore, a spisak dece u kesu
     pregledaca nema sta da trazi. */
  function posalji(put, telo, pristup) {
    var prekid = global.AbortController ? new global.AbortController() : null;
    var sat = global.setTimeout(function () { if (prekid) prekid.abort(); }, STRPLJENJE);
    var zaglavlja = { apikey: KLJUC, 'Content-Type': 'application/json' };
    if (pristup) zaglavlja.Authorization = 'Bearer ' + pristup;

    return global.fetch(ADRESA + put, {
      method: 'POST',
      headers: zaglavlja,
      body: JSON.stringify(telo || {}),
      signal: prekid ? prekid.signal : undefined
    }).then(function (o) {
      return o.text().then(function (tekst) {
        global.clearTimeout(sat);
        var sadrzaj = null;
        try { sadrzaj = tekst ? JSON.parse(tekst) : null; } catch (e) { /* nije JSON */ }
        return { status: o.status, ok: o.ok, sadrzaj: sadrzaj };
      });
    }).catch(function () {
      global.clearTimeout(sat);
      throw Greska('Nema veze sa serverom. Sve je sačuvano na telefonu i poslaće se kad bude mreže.', 'mreza');
    });
  }

  function zapamtiNalog(s, mejl) {
    nalog = {
      pristup: s.access_token,
      osvezenje: s.refresh_token,
      istice: Date.now() + (Number(s.expires_in) || 3600) * 1000 - 60000,
      mejl: mejl
    };
    pisi(NALOG_KEY, nalog);
  }

  function obnovi() {
    var stari = nalog;
    return posalji('/auth/v1/token?grant_type=refresh_token', { refresh_token: stari.osvezenje })
      .then(function (o) {
        if (nalog !== stari) throw Greska('Odjavljeno.', 'odjava');
        if (o.ok && o.sadrzaj) { zapamtiNalog(o.sadrzaj, stari.mejl); return nalog.pristup; }
        if (o.status >= 500 || o.status === 429) throw Greska('Server se trenutno ne odaziva.', 'mreza');
        nalog = null;
        pisi(NALOG_KEY, null);
        sinh.istekla = true;
        pisi(SINH_KEY, sinh);
        throw Greska('Prijava je istekla — prijavi se ponovo. Podaci na telefonu su sačuvani.', 'prijava');
      });
  }

  function dozvola() {
    if (!nalog) return Promise.reject(Greska('Odjavljeno.', 'odjava'));
    return nalog.istice > Date.now() ? Promise.resolve(nalog.pristup) : obnovi();
  }

  /* Poziv funkcije u bazi; istekla dozvola se jednom obnovi i pokusa ponovo. */
  function pozovi(ime, telo) {
    function jednom(pristup) { return posalji('/rest/v1/rpc/' + ime, telo, pristup); }
    return dozvola().then(jednom).then(function (o) {
      return o.status === 401 ? obnovi().then(jednom) : o;
    }).then(function (o) {
      if (o.ok) return o.sadrzaj;
      if (o.status >= 500 || o.status === 429) throw Greska('Server se trenutno ne odaziva.', 'mreza');
      throw Greska('Server nije prihvatio podatke: ' + ((o.sadrzaj && o.sadrzaj.message) || o.status));
    });
  }

  /* ---------- prijava ---------- */

  function prijavi(mejl, lozinka) {
    mejl = String(mejl || '').trim();
    return posalji('/auth/v1/token?grant_type=password', { email: mejl, password: lozinka }).then(function (o) {
      if (o.ok && o.sadrzaj && o.sadrzaj.access_token) {
        zapamtiNalog(o.sadrzaj, mejl);
        sinh.istekla = false;
        greska = '';
        return;
      }
      if (o.status === 429) throw Greska('Previše pokušaja. Sačekaj minut pa probaj ponovo.');
      if (o.status >= 500) throw Greska('Server se trenutno ne odaziva.', 'mreza');
      throw Greska('Mejl ili lozinka nisu tačni.');
    });
  }

  /* Odjava ne ceka mrezu: telefon zaboravlja nalog odmah. */
  function odjavi() {
    var stari = nalog;
    nalog = null;
    greska = '';
    pisi(NALOG_KEY, null);
    if (sinh.istekla) { sinh.istekla = false; pisi(SINH_KEY, sinh); }
    if (stari) posalji('/auth/v1/logout?scope=local', {}, stari.pristup).catch(function () { /* nema veze */ });
    obavesti();
  }

  /* Kad se evidencija na telefonu obrise ili zameni: sledeca razmena krece od
     pocetka, inace bi server mislio da telefon vec sve ima. */
  function zaboraviRazmenu() {
    sinh = praznaSinh();
    papiri = {};
    pisi(SINH_KEY, null);
    pisi(PAPIRI_KEY, null);
    obavesti();
  }

  /* ---------- razmena ---------- */

  function tabele() {
    var s = global.DB.state();
    return { igrac: s.igraci, testiranje: s.testovi };
  }

  /* Sta ceka slanje. Novo dete salje samo vlasnik - trenerovo ostaje na
     telefonu i broji se posebno. Obrisano koje server nije ni video ne ide. */
  function zaSlanje() {
    var t = tabele(), out = { igrac: [], testiranje: [], samoOvde: 0 };
    Object.keys(t).forEach(function (tabela) {
      t[tabela].forEach(function (z) {
        var ima = sinh.znano[tabela][z.id];
        if (ima === z.izmenjen || (!ima && z.obrisan)) return;
        if (tabela === 'igrac' && !ima && sinh.uloga === 'trener') { out.samoOvde++; return; }
        out[tabela].push(z);
      });
    });
    return out;
  }

  /* Ako se telefon isprazni ili odjavi dok razmena traje, ostatak se odbacuje -
     inace bi prazan telefon zapamtio da vec sve ima. */
  function jos(moja) {
    if (sinh !== moja || !nalog) throw Greska('Prekinuto.', 'odjava');
  }

  function povuci(ukupno) {
    var moja = sinh;
    return pozovi('sinh_povuci', { od: sinh.redni }).then(function (o) {
      jos(moja);
      if (!o.nalog) throw Greska('Ovaj nalog nije upisan u klub. Javi se onome ko vodi evidenciju.');
      if (sinh.klubId && sinh.klubId !== o.nalog.klubId) {
        throw Greska('Na ovom telefonu je evidencija drugog kluba. Obriši je pa se prijavi ponovo.');
      }
      var stiglo = { igraci: [], testovi: [] };
      o.zapisi.forEach(function (z) {
        (z.tabela === 'igrac' ? stiglo.igraci : stiglo.testovi).push(z.podaci);
      });
      if (o.zapisi.length) {
        var i = global.DB.spoji(stiglo, true);
        /* Ako telefon nije uspeo da sacuva, ne sme da se zapamti da jeste. */
        if (!i.sacuvano) throw Greska('Telefon nema mesta za podatke.');
        ukupno += i.dodato + i.osvezeno;
      }
      o.zapisi.forEach(function (z) { sinh.znano[z.tabela][z.podaci.id] = z.podaci.izmenjen; });
      sinh.klubId = o.nalog.klubId;
      sinh.klub = o.nalog.klub;
      sinh.ime = o.nalog.ime || '';
      sinh.uloga = o.nalog.uloga;
      sinh.redni = o.redni;
      pisi(SINH_KEY, sinh);
      return o.imaJos ? povuci(ukupno) : ukupno;
    });
  }

  function posaljiTabelu(tabela, zapisi) {
    if (!zapisi.length) return Promise.resolve();
    var deo = zapisi.slice(0, ODJEDNOM).map(function (z) {
      return { id: z.id, izmenjen: z.izmenjen, obrisan: !!z.obrisan, podaci: JSON.parse(JSON.stringify(z)) };
    });
    var moja = sinh;
    /* pamti se poslato vreme, a ne trenutno: ako trener u medjuvremenu nesto
       izmeni, to je nova promena i ide sledeci put */
    var poslato = deo.map(function (z) { return [z.id, z.izmenjen]; });
    return pozovi('sinh_upisi', { zapisi: deo, tabela: tabela }).then(function () {
      jos(moja);
      poslato.forEach(function (p) { sinh.znano[tabela][p[0]] = p[1]; });
      pisi(SINH_KEY, sinh);
      return posaljiTabelu(tabela, zapisi.slice(ODJEDNOM));
    });
  }

  /* Papiri stizu celi svaki put - malo ih je, a telefon ih samo prikazuje:
     upisuju se pravo u bazu, pa nema sta da se spaja. Vraca da li ima novog. */
  function povuciPapire() {
    var moja = sinh;
    return pozovi('sinh_papiri', {}).then(function (lista) {
      jos(moja);
      var novi = {};
      (lista || []).forEach(function (p) { novi[p.id] = p; });
      var isto = JSON.stringify(novi) === JSON.stringify(papiri);
      papiri = novi;
      pisi(PAPIRI_KEY, papiri);
      return isto ? 0 : 1;
    });
  }

  function naServeru(id) { return !!sinh.znano.igrac[id]; }

  /* Dete upisano malopre mozda jos nije stiglo u bazu: prvo se usklađuje, a
     ako je razmena vec bila u toku i nije ga zahvatila, jos jednom. */
  function saDetetom(id) {
    return uskladi().then(function () { return naServeru(id) ? 0 : uskladi(); });
  }

  function upisiPapir(id, papir) {
    return saDetetom(id)
      .then(function () { return pozovi('upisi_papir', { dete: id, papir: papir }); })
      .then(povuciPapire)
      .then(function () { obavesti(1); });
  }

  /* ---------- licni link za roditelje (samo vlasnik) ----------

     Linkovi i knjiga clanova se ne pamte na telefonu: kljuc u linku je
     dozvola za podatke jedne porodice, a u knjizi su adrese i brojevi
     dokumenata. Ekran ih trazi od baze svaki put kad se otvori. */

  function linkovi() { return pozovi('linkovi', {}); }

  function linkPoslat(rod) { return pozovi('link_poslat', { rod: rod }); }

  /* Stari link prestaje da radi; vraca novi kljuc. */
  function noviLink(rod) { return pozovi('novi_link', { rod: rod }); }

  /* Pocetni spisak: deca i roditelji pravo u bazu, pa razmena donese decu na
     telefon i papire uz njih. Pre toga se uskladjuje: dete koje je na ovom
     telefonu a jos nije u bazi inace bi dobilo dvojnika. */
  function uveziSpisak(redovi) {
    var ishod = null;
    return uskladi().then(function () {
      return pozovi('uvezi_spisak', { spisak: redovi });
    }).then(function (o) {
      ishod = o;
      return uskladi();
    }).then(function () { return ishod; });
  }

  function knjiga() { return pozovi('knjiga_clanova', {}); }

  /* Brise sve o detetu iz baze, a razmena ga onda obrise i sa telefona. */
  function zaboraviDete(id) {
    return saDetetom(id)
      .then(function () { return pozovi('zaboravi_dete', { dete: id }); })
      .then(uskladi);
  }

  /* Prvo se povuce, pa posalje, pa jos jednom povuce ono sto je server pri
     upisu ispravio. Dva poziva u isto vreme dele istu razmenu. */
  function uskladi() {
    if (uToku) return uToku;
    if (!nalog) return Promise.reject(Greska('Nisi prijavljen.', 'prijava'));
    var primljeno = 0;
    uToku = povuci(0).then(function (n) {
      primljeno = n;
      var ceka = zaSlanje();
      if (!ceka.igrac.length && !ceka.testiranje.length) return;
      return posaljiTabelu('igrac', ceka.igrac)
        .then(function () { return posaljiTabelu('testiranje', ceka.testiranje); })
        .then(function () { return povuci(0); })
        .then(function (n2) { primljeno += n2; });
    }).then(povuciPapire).then(function (novo) {
      primljeno += novo;
      sinh.poslednja = new Date().toISOString();
      pisi(SINH_KEY, sinh);
      greska = '';
      uToku = null;
      obavesti(primljeno);
      return primljeno;
    }, function (e) {
      uToku = null;
      if (e.vrsta !== 'odjava') greska = e.message;
      nemaMreze = e.vrsta === 'mreza';
      obavesti(primljeno);
      throw e;
    });
    obavesti();
    return uToku;
  }

  function stanje() {
    var ceka = zaSlanje();
    return {
      prijavljen: !!nalog,
      mejl: nalog ? nalog.mejl : '',
      klub: sinh.klub,
      ime: sinh.ime,
      uloga: sinh.uloga,
      istekla: !nalog && sinh.istekla,
      poslednja: sinh.poslednja,
      radi: !!uToku,
      greska: greska,
      nemaMreze: !!greska && nemaMreze,
      ceka: ceka.igrac.length + ceka.testiranje.length,
      samoOvde: ceka.samoOvde
    };
  }

  ucitaj();

  global.Server = {
    prijavi: prijavi,
    odjavi: odjavi,
    uskladi: uskladi,
    stanje: stanje,
    /* Trener ne menja ime ni datum rodjenja i ne dodaje decu. Vazi i kad
       prijava istekne - trenerov telefon time ne postaje vlasnicki. */
    trenerski: function () { return sinh.uloga === 'trener'; },
    zaboraviRazmenu: zaboraviRazmenu,
    papir: function (id) { return papiri[id] || null; },
    naServeru: naServeru,
    upisiPapir: upisiPapir,
    zaboraviDete: zaboraviDete,
    linkovi: linkovi,
    linkPoslat: linkPoslat,
    noviLink: noviLink,
    uveziSpisak: uveziSpisak,
    knjiga: knjiga,
    slusaj: function (f) { javi = f; }
  };
})(window);

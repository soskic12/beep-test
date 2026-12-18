/* Cuvanje podataka - localStorage, bez servera.
   Sve sto aplikacija zna stoji pod jednim kljucem, pa je izvoz = jedan JSON. */
(function (global) {
  'use strict';

  var KEY = 'beeptest.v1';
  var RUN_KEY = 'beeptest.run.v1';

  var DEFAULT_SETTINGS = {
    opomena: true,        // prvi promasaj je opomena, drugi ispadanje
    zvuk: true,
    najava: true,         // govorna najava nivoa
    odbrojavanje: 5,      // sekundi pre starta
    ekranBudan: true,
    poslednjaKopija: ''     // kad je poslednji put napravljen izvoz
  };

  var state = null;

  function uid() {
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function empty() {
    return { verzija: 1, igraci: [], testovi: [], podesavanja: clone(DEFAULT_SETTINGS) };
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* Svaka izmena ostavlja vreme - po njemu se pri sinhronizaciji zna koji je
     zapis noviji. Ne koristi se za prikaz, samo za spajanje.
     Pecat uvek ide napred: ako je prethodnu izmenu upisao telefon kome sat
     zuri, nova bi inace izgledala starija i bila odbacena. */
  function pecat(o) {
    var sad = Date.now();
    var pre = Date.parse(o.izmenjen || '');
    o.izmenjen = new Date(pre >= sad ? pre + 1 : sad).toISOString();
    return o;
  }

  function ziv(o) { return o && !o.obrisan; }

  /* Testiranja upisana pre nego sto je bilo vise vrsta testa su beep test. */
  function nadopuni(t) {
    if (t && !t.vrsta) t.vrsta = 'beep';
    if (t && !t.izmenjen) t.izmenjen = t.datum || new Date(0).toISOString();
    return t;
  }

  function nadopuniIgraca(p) {
    if (p && !p.izmenjen) p.izmenjen = p.kreiran || new Date(0).toISOString();
    return p;
  }

  function load() {
    var raw = null;
    try { raw = global.localStorage.getItem(KEY); } catch (e) { raw = null; }
    if (!raw) { state = empty(); return state; }
    try {
      var s = JSON.parse(raw);
      state = {
        verzija: 1,
        igraci: (Array.isArray(s.igraci) ? s.igraci : []).map(nadopuniIgraca),
        testovi: (Array.isArray(s.testovi) ? s.testovi : []).map(nadopuni),
        podesavanja: Object.assign(clone(DEFAULT_SETTINGS), s.podesavanja || {})
      };
    } catch (e) {
      state = empty();
    }
    return state;
  }

  /* Ko zeli da zna da se evidencija promenila (slanje u klub). */
  var naIzmenu = null;

  function save() {
    try {
      global.localStorage.setItem(KEY, JSON.stringify(state));
      if (naIzmenu) naIzmenu();
      return true;
    } catch (e) {
      global.alert('Podaci nisu sačuvani (memorija pregledača je puna ili je privatni režim).');
      return false;
    }
  }

  function get() { return state || load(); }

  /* ---------- igraci ---------- */

  /* Redosled po srpskoj latinici: C, C-kvacica, C-crtica, ..., D, DZ, Dj.
     Oznaka 'sr' je cirilicka, pa na latinicu daje pogresan red. */
  function igraci(saArhiviranim) {
    var list = get().igraci.filter(function (p) {
      return ziv(p) && (saArhiviranim || !p.arhiviran);
    });
    return list.sort(function (a, b) {
      var g = (a.grupa || '').localeCompare(b.grupa || '', 'sr-Latn');
      if (g !== 0) return g;
      return (a.ime || '').localeCompare(b.ime || '', 'sr-Latn');
    });
  }

  function igrac(id) {
    var list = get().igraci;
    for (var i = 0; i < list.length; i++) if (list[i].id === id && ziv(list[i])) return list[i];
    return null;
  }

  function dodajIgraca(p) {
    var novi = {
      id: uid(),
      ime: (p.ime || '').trim(),
      broj: (p.broj || '').trim(),
      grupa: (p.grupa || '').trim(),
      datumRodjenja: p.datumRodjenja || '',
      pol: p.pol || '',
      visina: p.visina || '',
      tezina: p.tezina || '',
      beleska: p.beleska || '',
      arhiviran: false,
      kreiran: new Date().toISOString()
    };
    pecat(novi);
    get().igraci.push(novi);
    save();
    return novi;
  }

  function izmeniIgraca(id, patch) {
    var p = igrac(id);
    if (!p) return null;
    Object.keys(patch).forEach(function (k) { p[k] = patch[k]; });
    pecat(p);
    save();
    return p;
  }

  function arhivirajIgraca(id, arhiviran) {
    return izmeniIgraca(id, { arhiviran: !!arhiviran });
  }

  /* Brisanje ostavlja trag: zapis ostaje sa oznakom obrisan, da se pri
     sinhronizaciji ne vrati sa drugog telefona kao "novi". */
  function obrisiIgraca(id) {
    get().igraci.forEach(function (p) {
      if (p.id === id) { p.obrisan = true; pecat(p); }
    });
    save();
  }

  function godine(p, naDan) {
    if (!p || !p.datumRodjenja) return null;
    var d = new Date(p.datumRodjenja);
    if (isNaN(d.getTime())) return null;
    var ref = naDan ? new Date(naDan) : new Date();
    if (isNaN(ref.getTime())) ref = new Date();
    var g = ref.getFullYear() - d.getFullYear();
    var m = ref.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && ref.getDate() < d.getDate())) g--;
    return g >= 0 && g < 120 ? g : null;
  }

  function grupe() {
    var set = {};
    get().igraci.forEach(function (p) { if (p.grupa) set[p.grupa] = true; });
    return Object.keys(set).sort(function (a, b) { return a.localeCompare(b, 'sr-Latn'); });
  }

  /* ---------- testovi ---------- */

  function testovi() {
    return get().testovi.filter(ziv).sort(function (a, b) {
      return (b.datum || '').localeCompare(a.datum || '');
    });
  }

  function test(id) {
    var list = get().testovi;
    for (var i = 0; i < list.length; i++) if (list[i].id === id && ziv(list[i])) return list[i];
    return null;
  }

  function sacuvajTest(t) {
    var s = get();
    nadopuni(t);
    pecat(t);
    upisiUKarton(t);
    if (t.id) {
      for (var i = 0; i < s.testovi.length; i++) {
        if (s.testovi[i].id === t.id) { s.testovi[i] = t; save(); return t; }
      }
    }
    t.id = t.id || uid();
    s.testovi.push(t);
    save();
    return t;
  }

  /* Ako vrsta testa kaze da neko merenje stoji i u kartonu igraca (visina,
     tezina), prepisuje se tamo - ali samo ako je ovo najskorije merenje, da
     naknadni unos starog merenja ne pregazi novije. */
  function upisiUKarton(t) {
    var v = global.Testovi.vrsta(t.vrsta);
    if (!v.uIgraca) return;
    (t.rezultati || []).forEach(function (r) {
      var p = igrac(r.igracId);
      if (!p || !r.vrednosti) return;
      if (imaNovijeMerenje(r.igracId, t)) return;
      var promenjen = false;
      Object.keys(v.uIgraca).forEach(function (kljuc) {
        var vrednost = r.vrednosti[kljuc];
        if (vrednost == null || vrednost === '') return;
        if (p[v.uIgraca[kljuc]] === String(vrednost)) return;
        p[v.uIgraca[kljuc]] = String(vrednost);
        promenjen = true;
      });
      if (promenjen) pecat(p);
    });
  }

  function imaNovijeMerenje(igracId, ovaj) {
    return get().testovi.some(function (t) {
      if (!ziv(t)) return false;
      if (t.id === ovaj.id || t.vrsta !== ovaj.vrsta) return false;
      if ((t.datum || '') <= (ovaj.datum || '')) return false;
      return (t.rezultati || []).some(function (r) { return r.igracId === igracId; });
    });
  }

  /* Poslednje merenje tela jednog igraca - za karton i za unos. */
  function poslednjeMerenje(igracId) {
    var svi = rezultatiIgraca(igracId, 'mere');
    return svi.length ? svi[svi.length - 1] : null;
  }

  function obrisiTest(id) {
    get().testovi.forEach(function (t) {
      if (t.id === id) { t.obrisan = true; pecat(t); }
    });
    save();
  }

  /* Svi rezultati jednog igraca, od najstarijeg ka najnovijem. */
  function rezultatiIgraca(igracId, vrsta) {
    var out = [];
    get().testovi.forEach(function (t) {
      if (!ziv(t)) return;
      if (vrsta && (t.vrsta || 'beep') !== vrsta) return;
      (t.rezultati || []).forEach(function (r) {
        if (r.igracId === igracId) {
          out.push(Object.assign({}, r, {
            testId: t.id, datum: t.datum, naziv: t.naziv, vrsta: t.vrsta || 'beep'
          }));
        }
      });
    });
    return out.sort(function (a, b) { return (a.datum || '').localeCompare(b.datum || ''); });
  }

  /* Vrste testova koje su vec radjene, od najskorije. */
  function vrsteUIstoriji() {
    var vidjene = {}, red = [];
    testovi().forEach(function (t) {
      var v = t.vrsta || 'beep';
      if (!vidjene[v]) { vidjene[v] = true; red.push(v); }
    });
    return red;
  }

  /* ---------- podesavanja ---------- */

  function podesavanja() { return get().podesavanja; }

  function postavi(k, v) {
    get().podesavanja[k] = v;
    save();
  }

  /* ---------- test u toku (oporavak posle osvezavanja) ---------- */

  function sacuvajTok(run) {
    try { global.localStorage.setItem(RUN_KEY, JSON.stringify(run)); } catch (e) { /* nema veze */ }
  }

  function ucitajTok() {
    try {
      var raw = global.localStorage.getItem(RUN_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function obrisiTok() {
    try { global.localStorage.removeItem(RUN_KEY); } catch (e) { /* nema veze */ }
  }

  /* Ima li testiranja koja nisu usla ni u jednu rezervnu kopiju?
     Vraca datum najnovijeg takvog testiranja, ili null ako je sve pokriveno. */
  function nijeUKopiji() {
    var lista = testovi();
    if (!lista.length) return null;
    var najnovije = lista[0].datum || '';
    var kopija = get().podesavanja.poslednjaKopija || '';
    return najnovije > kopija ? najnovije : null;
  }

  /* ---------- sinhronizacija ---------- */

  /* Sve sto je menjano od zadatog trenutka - i obrisano, jer i brisanje je
     promena koju drugi telefon mora da sazna.

     Granica hvata i samu milisekundu, ne samo posle nje: promena koja se desi
     u istoj milisekundi kao i sinhronizacija inace ne bi otisla nikad. Zapis
     viska ne smeta jer spajanje preskace ono sto nije novije. */
  function promene(odKad) {
    var granica = odKad || '';
    var s = get();
    function posle(o) { return (o.izmenjen || '') >= granica; }
    return {
      igraci: s.igraci.filter(posle),
      testovi: s.testovi.filter(posle)
    };
  }

  /* Isti sadrzaj, bez obzira na redosled polja - baza ga ne cuva. */
  function isto(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    var ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(function (k) { return isto(a[k], b[k]); });
  }

  /* Dete obrisano na zahtev roditelja stize kao prazna oznaka, bez imena. */
  function zaboravljen(o) { return !!o.obrisan && o.ime == null && !o.vrsta; }

  /* Spajanje: pobedjuje zapis sa novijim pecatom. Kod istog vremena ostaje
     zatecen, da spajanje bude ponovljivo i ne zavisi od redosleda.

     Kad zapis stize sa servera (odServera), kod istog vremena vazi njegov:
     server ume da ispravi ono sto mu je poslato - trener ne menja ime deteta -
     pa bi telefon inace zauvek pokazivao svoje. */
  function spoji(spolja, odServera) {
    var s = get();
    var izvestaj = { dodato: 0, osvezeno: 0, preskoceno: 0 };

    function prednost(novi, nas) {
      var a = novi.izmenjen || '', b = nas.izmenjen || '';
      if (a > b) return true;
      if (!odServera) return false;
      if (zaboravljen(novi)) return !zaboravljen(nas);
      return a === b && !isto(novi, nas);
    }

    function spojiJedno(nasi, novi) {
      for (var i = 0; i < nasi.length; i++) {
        if (nasi[i].id !== novi.id) continue;
        if (prednost(novi, nasi[i])) {
          nasi[i] = novi;
          izvestaj.osvezeno++;
        } else {
          izvestaj.preskoceno++;
        }
        return nasi;
      }
      nasi.push(novi);
      izvestaj.dodato++;
      return nasi;
    }

    ((spolja && spolja.igraci) || []).forEach(function (p) {
      s.igraci = spojiJedno(s.igraci, nadopuniIgraca(p));
    });
    ((spolja && spolja.testovi) || []).forEach(function (t) {
      s.testovi = spojiJedno(s.testovi, nadopuni(t));
    });

    izvestaj.sacuvano = save();
    return izvestaj;
  }

  /* ---------- izvoz / uvoz ---------- */

  function izvoz() {
    return JSON.stringify(get(), null, 2);
  }

  /* Upisuje se tek kad je kopija zaista preuzeta. */
  function zapamtiKopiju() {
    postavi('poslednjaKopija', new Date().toISOString());
  }

  function uvoz(tekst, spoji) {
    var s = JSON.parse(tekst);
    if (!s || !Array.isArray(s.igraci) || !Array.isArray(s.testovi)) {
      throw new Error('Datoteka nije izvoz beep test aplikacije.');
    }
    if (!spoji) {
      state = {
        verzija: 1,
        igraci: s.igraci.map(nadopuniIgraca),
        testovi: s.testovi.map(nadopuni),
        podesavanja: Object.assign(clone(DEFAULT_SETTINGS), s.podesavanja || {})
      };
    } else {
      var cur = get();
      var imaIgraca = {}; cur.igraci.forEach(function (p) { imaIgraca[p.id] = true; });
      s.igraci.forEach(function (p) { if (!imaIgraca[p.id]) cur.igraci.push(nadopuniIgraca(p)); });
      var imaTesta = {}; cur.testovi.forEach(function (t) { imaTesta[t.id] = true; });
      s.testovi.forEach(function (t) { if (!imaTesta[t.id]) cur.testovi.push(nadopuni(t)); });
    }
    save();
    return state;
  }

  /* CSV jednog testiranja - kolone su one koje ta vrsta testa trazi. */
  function csvTesta(t) {
    var v = global.Testovi.vrsta(t.vrsta);
    var zaglavlje = ['datum', 'test', 'igrac', 'broj', 'grupa']
      .concat(v.kolone).concat(['status', 'beleska']);
    var redovi = [zaglavlje];
    (t.rezultati || []).forEach(function (r) {
      redovi.push([t.datum || '', t.naziv || '', r.ime || '', r.broj || '', r.grupa || '']
        .concat(v.red(r)).concat([r.status || '', r.beleska || '']));
    });
    return uCsv(redovi);
  }

  /* CSV svih rezultata - vrste se mesaju, pa stoji samo glavni rezultat. */
  function csv() {
    var redovi = [['datum', 'test', 'vrsta', 'igrac', 'broj', 'grupa', 'rezultat', 'jedinica', 'status', 'beleska']];
    testovi().slice().reverse().forEach(function (t) {
      var v = global.Testovi.vrsta(t.vrsta);
      (t.rezultati || []).forEach(function (r) {
        var g = v.glavna(r);
        redovi.push([
          t.datum || '', t.naziv || '', v.naziv, r.ime || '', r.broj || '', r.grupa || '',
          g == null ? '' : g, v.jedinica || '', r.status || '', r.beleska || ''
        ]);
      });
    });
    return uCsv(redovi);
  }

  function uCsv(redovi) {
    return redovi.map(function (r) {
      return r.map(function (c) {
        var v = c == null ? '' : String(c);
        return /[",;\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(';');
    }).join('\r\n');
  }

  global.DB = {
    uid: uid,
    load: load,
    save: save,
    state: get,
    igraci: igraci,
    igrac: igrac,
    dodajIgraca: dodajIgraca,
    izmeniIgraca: izmeniIgraca,
    arhivirajIgraca: arhivirajIgraca,
    obrisiIgraca: obrisiIgraca,
    godine: godine,
    grupe: grupe,
    testovi: testovi,
    test: test,
    sacuvajTest: sacuvajTest,
    obrisiTest: obrisiTest,
    rezultatiIgraca: rezultatiIgraca,
    podesavanja: podesavanja,
    postavi: postavi,
    sacuvajTok: sacuvajTok,
    ucitajTok: ucitajTok,
    obrisiTok: obrisiTok,
    izvoz: izvoz,
    uvoz: uvoz,
    uCsv: uCsv,
    csv: csv,
    promene: promene,
    spoji: spoji,
    slusaj: function (f) { naIzmenu = f; },
    nijeUKopiji: nijeUKopiji,
    zapamtiKopiju: zapamtiKopiju,
    csvTesta: csvTesta,
    vrsteUIstoriji: vrsteUIstoriji,
    poslednjeMerenje: poslednjeMerenje
  };
})(window);

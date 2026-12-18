/* Ekrani aplikacije. Bez okvira i bez prevodjenja koda - obican JS. */
(function (global) {
  'use strict';

  var P = global.Protocol;
  /* Isti broj stoji i u sw.js (KES) - provera ih uporedjuje, da se ne
     razidju. Kad se objavi izmena, podize se na oba mesta. */
  var VERZIJA = 'v13';
  var app = document.getElementById('app');
  var trakaEl = document.getElementById('traka');

  var run = null;            // test koji je u toku
  var nacrt = null;          // rezultati na ekranu sazetka, pre cuvanja
  var ekranLock = null;

  /* ---------- sitnice ---------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function fmtDatum(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear() + '.';
  }

  function fmtDatumVreme(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return fmtDatum(iso) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function danas() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function fmtVreme(sek) {
    var s = Math.max(0, Math.round(sek || 0));
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  function poruka(tekst) {
    var stara = document.querySelector('.poruka');
    if (stara) stara.remove();
    var d = document.createElement('div');
    d.className = 'poruka';
    d.textContent = tekst;
    document.body.appendChild(d);
    global.setTimeout(function () { d.remove(); }, 2600);
  }

  function idi(hash) { global.location.hash = hash; }

  function vrednost(sel) {
    var e = app.querySelector(sel);
    return e ? e.value.trim() : '';
  }

  var STATUSI = { aktivan: 'u trci', opomena: 'opomena', ispao: 'ispao', odustao: 'odustao', povreda: 'povreda', zavrsio: 'završio' };

  function statusTekst(status) { return STATUSI[status] || status || ''; }

  function statusZnak(status) {
    var boja = { ispao: 'crveno', odustao: 'zuto', povreda: 'crveno', zavrsio: 'zeleno' }[status] || '';
    return '<span class="znak ' + boja + '">' + esc(statusTekst(status)) + '</span>';
  }

  /* Srpska mnozina: 1 test, 2-4 testa, 5+ testova. */
  function mnozina(n, jedan, dva, pet) {
    var d = n % 10, st = n % 100;
    if (d === 1 && st !== 11) return jedan;
    if (d >= 2 && d <= 4 && (st < 12 || st > 14)) return dva;
    return pet;
  }

  /* Na plocici nema mesta za puno ime: "Marko Markovic" -> "Marko M." */
  function kratkoIme(ime) {
    var delovi = String(ime || '').trim().split(/\s+/);
    if (delovi.length < 2) return delovi[0] || '';
    return delovi[0] + ' ' + delovi[delovi.length - 1].charAt(0) + '.';
  }

  /* Pitanje sa ponudjenim odgovorima; vraca obecanje sa izabranom vrednoscu. */
  function pitaj(naslov, opcije) {
    return new Promise(function (resolve) {
      var omot = document.createElement('div');
      omot.className = 'odbrojavanje';
      omot.innerHTML =
        '<div class="kartica" style="min-width:260px;max-width:90vw">' +
        '<h2>' + esc(naslov) + '</h2>' +
        opcije.map(function (o, i) {
          return '<button class="' + (o.klasa || '') + '" data-i="' + i + '" style="width:100%;margin-top:8px">' + esc(o.tekst) + '</button>';
        }).join('') +
        '<button class="tiho" data-i="-1" style="width:100%;margin-top:8px">Odustani</button>' +
        '</div>';
      omot.addEventListener('click', function (ev) {
        var b = ev.target.closest('button');
        if (!b) return;
        omot.remove();
        var i = parseInt(b.getAttribute('data-i'), 10);
        resolve(i >= 0 ? opcije[i].vrednost : null);
      });
      document.body.appendChild(omot);
    });
  }

  /* Datoteka za uvoz ume da bude snimljena kao ANSI (Notepad, Excel na nasim
     podesavanjima). Citanje takve datoteke kao UTF-8 pretvara s, c, dj i z u
     zamenske znake i ime igraca je zauvek pokvareno, pa se tu vraca na
     windows-1250 - kodnu stranu srpske latinice na Windowsu. */
  function dekodiraj(sadrzaj) {
    if (typeof sadrzaj === 'string') return { tekst: skiniBOM(sadrzaj), kodna: 'utf-8' };
    var bajtovi = new Uint8Array(sadrzaj);
    try {
      var tekst = new global.TextDecoder('utf-8', { fatal: true }).decode(bajtovi);
      return { tekst: skiniBOM(tekst), kodna: 'utf-8' };
    } catch (e) {
      return { tekst: skiniBOM(new global.TextDecoder('windows-1250').decode(bajtovi)), kodna: 'windows-1250' };
    }
  }

  function skiniBOM(t) { return t.charAt(0) === '﻿' ? t.slice(1) : t; }

  function preuzmi(imeDatoteke, sadrzaj, tip) {
    try {
      var blob = new Blob([sadrzaj], { type: (tip || 'application/json') + ';charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = imeDatoteke;
      document.body.appendChild(a);
      a.click();
      global.setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------- ekran ostaje budan ---------- */

  function drziEkran() {
    try {
      if (!navigator.wakeLock || !global.DB.podesavanja().ekranBudan) return;
      navigator.wakeLock.request('screen').then(function (l) { ekranLock = l; }, function () {});
    } catch (e) { /* nema veze */ }
  }

  function pustiEkran() {
    try { if (ekranLock) ekranLock.release(); } catch (e) { /* nema veze */ }
    ekranLock = null;
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && run && (run.status === 'trci' || run.status === 'odbrojavanje')) drziEkran();
  });

  /* ---------- ruter ---------- */

  var RUTE = [
    { re: /^#\/igraci$/, f: ekranIgraci },
    { re: /^#\/igrac\/([^/]+)$/, f: ekranIgrac },
    { re: /^#\/igrac\/([^/]+)\/izmena$/, f: ekranFormaIgraca },
    { re: /^#\/novi-igrac$/, f: function () { ekranFormaIgraca(null); } },
    { re: /^#\/papiri$/, f: ekranPapiri },
    { re: /^#\/papiri\/([^/]+)$/, f: ekranFormaPapira },
    { re: /^#\/linkovi$/, f: ekranLinkovi },
    { re: /^#\/uvoz-spiska$/, f: ekranUvozSpiska },
    { re: /^#\/knjiga$/, f: ekranKnjiga },
    { re: /^#\/testovi$/, f: ekranTestovi },
    { re: /^#\/test\/([^/]+)$/, f: ekranTest },
    { re: /^#\/izvestaj\/([^/]+)$/, f: ekranIzvestaj },
    { re: /^#\/novi$/, f: ekranIzborTesta },
    { re: /^#\/novi\/beep$/, f: ekranPriprema },
    { re: /^#\/unos\/([^/]+)$/, f: ekranUnos },
    { re: /^#\/tok$/, f: ekranTok },
    { re: /^#\/sazetak$/, f: ekranSazetak },
    { re: /^#\/podesavanja$/, f: ekranPodesavanja }
  ];

  function nacrtajTraku(hash) {
    var stavke = [
      { h: '#/igraci', i: '👥', t: 'Igrači' },
      { h: '#/novi', i: '▶', t: 'Novi test' },
      { h: '#/testovi', i: '📋', t: 'Testovi' },
      { h: '#/podesavanja', i: '⚙', t: 'Podešavanja' }
    ];
    trakaEl.innerHTML = stavke.map(function (s) {
      var akt = hash.indexOf(s.h) === 0 ? ' aktivna' : '';
      return '<a class="' + akt.trim() + '" href="' + s.h + '"><span class="ikona">' + s.i + '</span>' + s.t + '</a>';
    }).join('');
  }

  function crtaj() {
    var hash = global.location.hash || '#/igraci';
    // ekran testiranja zauzima ceo prozor i ima svoju traku
    var uToku = hash === '#/tok';
    document.body.classList.toggle('trci', uToku);
    trakaEl.style.display = uToku ? 'none' : '';
    nacrtajTraku(hash);
    for (var i = 0; i < RUTE.length; i++) {
      var m = hash.match(RUTE[i].re);
      if (m) { RUTE[i].f(m[1]); return; }
    }
    idi('#/igraci');
  }

  global.addEventListener('hashchange', crtaj);

  /* ---------- igraci ---------- */

  var filterGrupa = '';
  var pretraga = '';
  var prikaziArhivirane = false;

  function ekranIgraci() {
    var trenerski = global.Server.trenerski();
    var svi = global.DB.igraci(prikaziArhivirane);
    var grupe = global.DB.grupe();
    var lista = svi.filter(function (p) {
      if (filterGrupa && p.grupa !== filterGrupa) return false;
      if (pretraga && (p.ime + ' ' + p.broj).toLowerCase().indexOf(pretraga.toLowerCase()) < 0) return false;
      return true;
    });

    app.innerHTML =
      '<div class="zaglavlje"><h1>Igrači</h1>' +
      (trenerski ? '' : '<a class="dugme glavno" href="#/novi-igrac">+ Novi</a>') + '</div>' +
      opomenaZaPrijavu() +
      '<input id="pretraga" placeholder="Pretraga po imenu ili broju" value="' + esc(pretraga) + '">' +
      (grupe.length ? '<label>Grupa</label><select id="grupa">' +
        '<option value="">— sve grupe —</option>' +
        grupe.map(function (g) {
          return '<option value="' + esc(g) + '"' + (g === filterGrupa ? ' selected' : '') + '>' + esc(g) + '</option>';
        }).join('') + '</select>' : '') +
      vezaNaPapire() +
      '<div class="razmak">' +
      (lista.length ? lista.map(kartaIgraca).join('') : prvaUputstva(svi.length)) +
      '</div>' +
      '<div class="sredina razmak"><button class="tiho malo" id="arh">' +
      (prikaziArhivirane ? 'Sakrij arhivirane' : 'Prikaži i arhivirane') + '</button></div>';

    app.querySelector('#pretraga').addEventListener('input', function (e) {
      pretraga = e.target.value;
      var poz = e.target.selectionStart;
      ekranIgraci();
      var novo = app.querySelector('#pretraga');
      novo.focus();
      novo.setSelectionRange(poz, poz);
    });
    var g = app.querySelector('#grupa');
    if (g) g.addEventListener('change', function (e) { filterGrupa = e.target.value; ekranIgraci(); });
    app.querySelector('#arh').addEventListener('click', function () {
      prikaziArhivirane = !prikaziArhivirane;
      ekranIgraci();
    });
  }

  /* Prazan spisak: trener koji prvi put otvori aplikaciju treba da zna
     odakle se krece, a ne samo da nema igraca. */
  function prvaUputstva(imaIgraca) {
    if (imaIgraca) {
      return '<div class="prazno">Nijedan igrač ne odgovara pretrazi.</div>';
    }
    if (global.Server.trenerski()) {
      return '<div class="prazno">Spisak dece vodi vlasnik evidencije. Pojaviće se ovde čim telefon dobije mrežu.</div>';
    }
    return '<div class="kartica uputstvo">' +
      '<h2>Za početak</h2>' +
      '<ol>' +
      '<li>Dodaj igrače dugmetom <b>+ Novi</b> — ime, broj dresa i grupa su dovoljni.</li>' +
      '<li>Idi na <b>Novi test</b> i izaberi šta radiš danas.</li>' +
      '<li>Posle testiranja napravi <b>rezervnu kopiju</b> u Podešavanjima — podaci stoje samo na ovom uređaju.</li>' +
      '<li>Ako klub već ima zajedničku evidenciju, samo se <a href="#/podesavanja">prijavi</a> i spisak stiže sam.</li>' +
      '</ol></div>';
  }

  function kartaIgraca(p) {
    var rez = global.DB.rezultatiIgraca(p.id);
    /* Poslednji rezultat se prikazuje po svojoj vrsti testa - igrac ima i
       beep i sprint i merenje, a ta tri se ne porede medjusobno. */
    var zadnji = rez.length ? rez[rez.length - 1] : null;
    var vrsta = zadnji ? global.Testovi.vrsta(zadnji.vrsta) : null;
    var god = global.DB.godine(p);
    return '<a class="kartica klik red" href="#/igrac/' + esc(p.id) + '" style="color:inherit;text-decoration:none">' +
      '<div class="rast">' +
      '<div class="ime-igraca"><b>' + esc(p.ime || '(bez imena)') + '</b>' +
      (p.broj ? ' <span class="slab">#' + esc(p.broj) + '</span>' : '') +
      (p.arhiviran ? ' <span class="znak">arhiviran</span>' : '') + '</div>' +
      '<div class="slab skraceno">' +
      [p.grupa, god != null ? god + ' god.' : '', rez.length + ' ' + mnozina(rez.length, 'test', 'testa', 'testova')]
        .filter(Boolean).join(' · ') + '</div>' +
      '</div>' +
      '<div class="sredina ishod">' +
      (zadnji ? '<div class="krupno">' + esc(vrsta.prikaz(zadnji)) + '</div>' +
        '<div class="slab">' + esc(vrsta.kratko) + ' · ' + fmtDatum(zadnji.datum) + '</div>'
        : '<div class="slab">nema rezultata</div>') +
      '</div></a>';
  }

  function ekranFormaIgraca(id) {
    var p = id ? global.DB.igrac(id) : null;
    var trenerski = global.Server.trenerski();
    if ((id && !p) || (!id && trenerski)) { idi('#/igraci'); return; }
    var zakljucano = trenerski ? ' disabled' : '';
    var v = p || { ime: '', broj: '', grupa: '', datumRodjenja: '', pol: '', visina: '', tezina: '', beleska: '' };
    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button><h1>' + (p ? 'Izmena igrača' : 'Novi igrač') + '</h1></div>' +
      '<div class="kartica">' +
      (trenerski ? '<div class="slab">Ime, datum rođenja i pol menja vlasnik evidencije.</div>' : '') +
      '<label for="ime">Ime i prezime *</label><input id="ime" value="' + esc(v.ime) + '" autocomplete="off"' + zakljucano + '>' +
      '<label for="broj">Broj (dres)</label><input id="broj" value="' + esc(v.broj) + '" inputmode="numeric">' +
      '<label for="grupa">Grupa / ekipa</label><input id="grupa" value="' + esc(v.grupa) + '" list="grupe" autocomplete="off">' +
      '<datalist id="grupe">' + global.DB.grupe().map(function (g) { return '<option value="' + esc(g) + '">'; }).join('') + '</datalist>' +
      '<label for="rodjen">Datum rođenja <span class="slab">(za VO2max po uzrastu)</span></label>' +
      '<input id="rodjen" type="date" value="' + esc(v.datumRodjenja) + '"' + zakljucano + '>' +
      '<label for="pol">Pol</label><select id="pol"' + zakljucano + '>' +
      ['', 'M', 'Z'].map(function (x) {
        return '<option value="' + x + '"' + (x === v.pol ? ' selected' : '') + '>' + (x === '' ? '—' : (x === 'M' ? 'Muški' : 'Ženski')) + '</option>';
      }).join('') + '</select>' +
      '<div class="red" style="gap:12px">' +
      '<div class="rast"><label for="visina">Visina (cm)</label><input id="visina" inputmode="numeric" value="' + esc(v.visina) + '"></div>' +
      '<div class="rast"><label for="tezina">Težina (kg)</label><input id="tezina" inputmode="numeric" value="' + esc(v.tezina) + '"></div>' +
      '</div>' +
      '<label for="beleska">Beleška</label><textarea id="beleska">' + esc(v.beleska) + '</textarea>' +
      '</div>' +
      '<div class="dugmad puno"><button class="glavno" id="sacuvaj">Sačuvaj</button></div>';

    app.querySelector('#nazad').addEventListener('click', function () { history.back(); });
    app.querySelector('#sacuvaj').addEventListener('click', function () {
      var podaci = {
        ime: vrednost('#ime'), broj: vrednost('#broj'), grupa: vrednost('#grupa'),
        datumRodjenja: vrednost('#rodjen'), pol: vrednost('#pol'),
        visina: vrednost('#visina'), tezina: vrednost('#tezina'), beleska: vrednost('#beleska')
      };
      if (!podaci.ime) { poruka('Ime je obavezno.'); return; }
      if (p) {
        global.DB.izmeniIgraca(p.id, podaci);
        poruka('Sačuvano.');
        idi('#/igrac/' + p.id);
      } else {
        var novi = global.DB.dodajIgraca(podaci);
        poruka('Igrač dodat.');
        idi('#/igrac/' + novi.id);
      }
    });
  }

  function ekranIgrac(id) {
    var p = global.DB.igrac(id);
    if (!p) { idi('#/igraci'); return; }
    var sviRez = global.DB.rezultatiIgraca(id);
    var god = global.DB.godine(p);

    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button>' +
      '<h1 class="skraceno">' + esc(p.ime) + '</h1>' +
      '<a class="dugme malo" href="#/igrac/' + esc(p.id) + '/izmena">Izmeni</a></div>' +
      '<div class="kartica slab">' +
      zaglavljeIgraca(p, god) +
      (p.beleska ? '<div style="margin-top:6px">' + esc(p.beleska) + '</div>' : '') +
      '</div>' +
      karticaPapira(p) +
      (sviRez.length ? poVrstama(sviRez).map(karticaVrste).join('')
        : '<div class="prazno">Još nema odrađenih testova za ovog igrača.</div>') +
      (global.Server.trenerski() ? '' :
        '<div class="dugmad razmak"><button id="arhiviraj">' + (p.arhiviran ? 'Vrati iz arhive' : 'Arhiviraj') + '</button>' +
        '<button class="opasno" id="obrisi">Obriši igrača</button></div>');

    app.querySelector('#nazad').addEventListener('click', function () { idi('#/igraci'); });
    if (global.Server.trenerski()) return;
    app.querySelector('#arhiviraj').addEventListener('click', function () {
      global.DB.arhivirajIgraca(p.id, !p.arhiviran);
      poruka(p.arhiviran ? 'Vraćen iz arhive.' : 'Arhiviran — ne pojavljuje se pri izboru učesnika.');
      ekranIgrac(id);
    });
    app.querySelector('#obrisi').addEventListener('click', function () {
      if (global.Server.naServeru(p.id)) { obrisiSve(p, this); return; }
      var upozorenje = sviRez.length
        ? 'Igrač ima ' + sviRez.length + ' rezultat(a). Brisanjem se gubi veza sa istorijom (rezultati u testovima ostaju upisani pod imenom). Obrisati?'
        : 'Obrisati igrača?';
      if (!global.confirm(upozorenje)) return;
      global.DB.obrisiIgraca(p.id);
      poruka('Obrisano.');
      idi('#/igraci');
    });
  }

  /* Iz evidencije kluba dete se brise samo celo: na zahtev roditelja, ili
     najkasnije godinu dana posto ode. Ko samo prestane da trenira - arhivira se. */
  function obrisiSve(p, dugme) {
    if (!global.confirm('Briše se SVE o detetu ' + p.ime + ': karton, roditelj, saglasnosti i rezultati u svim testovima, ' +
      'iz baze i sa telefona svih trenera. Ne može da se vrati. Obrisati?')) return;
    dugme.disabled = true;
    global.Server.zaboraviDete(p.id).then(function () {
      poruka('Obrisano svuda.');
      idi('#/igraci');
    }, function (e) {
      dugme.disabled = false;
      global.alert('Nije obrisano. ' + e.message);
    });
  }

  /* ---------- papiri: roditelj, saglasnosti, lekarski ---------- */

  var SAGLASNOSTI = [
    { k: 'slike', naziv: 'Slike i snimci', sme: 'smeSlika' },
    { k: 'ime', naziv: 'Ime uz sliku', sme: 'smeIme' },
    { k: 'elbraco', naziv: 'Elbraco prenosi', sme: 'smeElbraco' },
    { k: 'lekarski', naziv: 'Datum lekarskog' }
  ];

  function pomeriDatum(dana, meseci) {
    var d = new Date();
    d.setMonth(d.getMonth() + (meseci || 0));
    d.setDate(d.getDate() + dana);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /* Pregled za takmicenje vazi sest meseci; mesec dana ranije se opominje. */
  function lekarski(pap) {
    var kraj = pap && pap.lekarskiDo;
    if (!kraj) return { red: 3, tekst: 'nema', boja: '' };
    if (kraj < danas()) return { red: 0, tekst: 'istekao ' + fmtDatum(kraj), boja: 'crveno' };
    if (kraj < pomeriDatum(30)) return { red: 1, tekst: 'ističe ' + fmtDatum(kraj), boja: 'zuto' };
    return { red: 2, tekst: 'do ' + fmtDatum(kraj), boja: 'zeleno' };
  }

  function daNe(pap, s) {
    var odgovor = pap && pap.saglasnosti[s.k];
    if (!odgovor) return '<span class="znak">nema papira</span>';
    if (s.sme ? pap[s.sme] : odgovor.dato) return '<span class="znak zeleno">DA</span>';
    /* ime i prenos ne vrede bez saglasnosti za same slike */
    return '<span class="znak crveno">NE</span>' + (odgovor.dato && !pap.ispis ? ' <span class="slab">bez slika ne važi</span>' : '');
  }

  function karticaPapira(p) {
    var s = global.Server.stanje();
    if (!s.klub) return '';
    var pap = global.Server.papir(p.id);
    var l = lekarski(pap);
    var rod = pap && pap.roditelj;
    var telefon = rod && rod.telefon ? rod.telefon : '';
    return '<div class="kartica"><h2>Papiri</h2>' +
      '<table class="tabela papiri">' +
      SAGLASNOSTI.slice(0, 3).map(function (g) {
        return '<tr><td>' + g.naziv + '</td><td class="broj">' + daNe(pap, g) + '</td></tr>';
      }).join('') +
      '<tr><td>Lekarski</td><td class="broj"><span class="znak ' + l.boja + '">' + esc(l.tekst) + '</span></td></tr>' +
      '<tr><td>Roditelj</td><td class="broj">' + (rod ? esc(rod.ime) : '<span class="slab">nije upisan</span>') +
      (telefon ? '<br><a href="tel:' + esc(telefon.split(',')[0].replace(/[^\d+]/g, '')) + '">' + esc(telefon) + '</a>' : '') +
      (rod && rod.telefon2 ? '<br><a href="tel:' + esc(rod.telefon2.replace(/[^\d+]/g, '')) + '">' + esc(rod.telefon2) + '</a>' : '') + '</td></tr>' +
      '<tr><td>List „Upis u klub“</td><td class="broj">' + (pap && pap.list ? '<span class="znak zeleno">' + fmtDatum(pap.list) + '</span>'
        : '<span class="znak">nije predat</span>') + '</td></tr>' +
      (s.uloga === 'vlasnik' && rod ? '<tr><td>Link roditelja</td><td class="broj">' + stanjeLinka(pap.link) + '</td></tr>' : '') +
      '</table>' +
      (pap && pap.ispis ? '<div class="slab razmak">Otišao iz kluba ' + fmtDatum(pap.ispis) + '</div>' : '') +
      (s.uloga === 'vlasnik' ? '<div class="dugmad puno razmak"><a class="dugme" href="#/papiri/' + esc(p.id) + '">' +
        (pap && (rod || Object.keys(pap.saglasnosti).length) ? 'Izmeni papire' : 'Upiši papire') + '</a></div>' : '') +
      '</div>';
  }

  function clanovi() {
    return global.DB.igraci(false).filter(function (p) {
      var pap = global.Server.papir(p.id);
      return global.Server.naServeru(p.id) && !(pap && pap.ispis);
    });
  }

  function vezaNaPapire() {
    if (!global.Server.stanje().klub) return '';
    var deca = clanovi(), bez = 0, uskoro = 0;
    if (!deca.length) return '';
    deca.forEach(function (p) {
      var pap = global.Server.papir(p.id);
      if (!pap || !pap.saglasnosti.slike) bez++;
      if (lekarski(pap).red < 2) uskoro++;
    });
    return '<a class="kartica klik red razmak" href="#/papiri" style="color:inherit;text-decoration:none">' +
      '<div class="rast"><b>Papiri i lekarski</b><div class="slab">' +
      ([bez ? bez + ' bez saglasnosti' : '', uskoro ? uskoro + ' za obnovu lekarskog' : '']
        .filter(Boolean).join(' · ') || 'sve je u redu') +
      '</div></div><span class="slab">›</span></a>';
  }

  var prikazPapira = 'svi';

  /* Pitanje pred svaku objavu: ko sme na sliku. I: kome istice lekarski. */
  function ekranPapiri() {
    var PRIKAZI = [
      { k: 'svi', t: 'Sva deca', f: function () { return true; } },
      { k: 'slika', t: 'Sme na sliku', f: function (pap) { return !!pap && pap.smeSlika; } },
      { k: 'ne', t: 'Ne sme na sliku', f: function (pap) { return !pap || !pap.smeSlika; } },
      { k: 'bez', t: 'Bez papira', f: function (pap) { return !pap || !pap.saglasnosti.slike; } },
      { k: 'lekarski', t: 'Proveri lekarski', f: function (pap) { return lekarski(pap).red !== 2; } },
      { k: 'list', t: 'Nije predat list', f: function (pap) { return !pap || !pap.list; } }
    ].concat(global.Server.stanje().uloga === 'vlasnik' ? [
      { k: 'link', t: 'Roditelj nije popunio link', f: function (pap) { return !pap || !pap.link || !pap.link.popunjen; } }
    ] : []);
    var prikaz = PRIKAZI.filter(function (x) { return x.k === prikazPapira; })[0] || PRIKAZI[0];
    var grupe = global.DB.grupe();
    var deca = clanovi().filter(function (p) {
      return (!filterGrupa || p.grupa === filterGrupa) && prikaz.f(global.Server.papir(p.id));
    });
    if (prikazPapira === 'lekarski') {
      deca.sort(function (a, b) { return lekarski(global.Server.papir(a.id)).red - lekarski(global.Server.papir(b.id)).red; });
    }
    var granica = pomeriDatum(0, -12);
    var zaBrisanje = global.DB.igraci(true).filter(function (p) {
      var pap = global.Server.papir(p.id);
      return pap && pap.ispis && pap.ispis <= granica;
    });
    function kvacica(da) { return da ? '<b class="da" aria-label="da">✓</b>' : '<span class="slab" aria-label="ne">–</span>'; }

    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button><h1>Papiri</h1></div>' +
      karticaLinkova() +
      (zaBrisanje.length && !global.Server.trenerski() ? '<div class="kartica opomena-kopija"><b>Otišli pre više od godinu dana</b>' +
        '<div class="slab">Roditeljima je obećano da se podaci do tada obrišu.</div>' +
        zaBrisanje.map(function (p) { return '<div style="margin-top:8px"><a href="#/igrac/' + esc(p.id) + '">' + esc(p.ime) + '</a></div>'; }).join('') +
        '</div>' : '') +
      '<div class="red" style="gap:12px;align-items:flex-end">' +
      '<div class="rast"><label for="prikaz">Prikaži</label><select id="prikaz">' + PRIKAZI.map(function (x) {
        return '<option value="' + x.k + '"' + (x === prikaz ? ' selected' : '') + '>' + x.t + '</option>';
      }).join('') + '</select></div>' +
      (grupe.length ? '<div class="rast"><label for="grupa">Grupa</label><select id="grupa"><option value="">sve</option>' +
        grupe.map(function (g) {
          return '<option value="' + esc(g) + '"' + (g === filterGrupa ? ' selected' : '') + '>' + esc(g) + '</option>';
        }).join('') + '</select></div>' : '') +
      '</div>' +
      (deca.length ? '<div class="kartica razmak"><table class="tabela papiri">' +
        '<tr><th>' + deca.length + ' ' + mnozina(deca.length, 'dete', 'deteta', 'dece') + '</th><th>Slika</th><th>Ime</th><th>Elbr.</th><th>List</th><th class="broj">Lekarski</th></tr>' +
        deca.map(function (p) {
          var pap = global.Server.papir(p.id) || {};
          var l = lekarski(pap);
          return '<tr><td><a href="#/igrac/' + esc(p.id) + '">' + esc(p.ime) + '</a></td>' +
            '<td>' + kvacica(pap.smeSlika) + '</td><td>' + kvacica(pap.smeIme) + '</td><td>' + kvacica(pap.smeElbraco) + '</td>' +
            '<td>' + kvacica(!!pap.list) + '</td>' +
            '<td class="broj lek ' + l.boja + '">' + esc(l.tekst) + '</td></tr>';
        }).join('') + '</table></div>' : '<div class="prazno">Nema dece za ovaj izbor.</div>');

    app.querySelector('#nazad').addEventListener('click', function () { idi('#/igraci'); });
    app.querySelector('#prikaz').addEventListener('change', function (e) { prikazPapira = e.target.value; ekranPapiri(); });
    var g = app.querySelector('#grupa');
    if (g) g.addEventListener('change', function (e) { filterGrupa = e.target.value; ekranPapiri(); });
  }

  var izvorPapira = 'pristupnica';   // pamti se dok se unosi gomila istih papira

  function ekranFormaPapira(id) {
    var p = global.DB.igrac(id);
    var s = global.Server.stanje();
    if (!p || s.uloga !== 'vlasnik') { idi('#/igraci'); return; }
    var pap = global.Server.papir(id) || { saglasnosti: {} };
    var rod = pap.roditelj || {};
    var odgovori = {};
    SAGLASNOSTI.forEach(function (g) { if (pap.saglasnosti[g.k]) odgovori[g.k] = pap.saglasnosti[g.k].dato; });

    function polje(oznaka, naziv, vred, jos) {
      return '<label for="' + oznaka + '">' + naziv + '</label><input id="' + oznaka + '" value="' + esc(vred) + '" ' + (jos || '') + '>';
    }

    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button><h1 class="skraceno">' + esc(p.ime) + '</h1></div>' +
      '<div class="kartica"><h2>Roditelj ili staratelj</h2>' +
      polje('rime', 'Ime i prezime', rod.ime, 'autocomplete="off"') +
      polje('rtel', 'Telefon', rod.telefon, 'type="tel" autocomplete="off"') +
      polje('rtel2', 'Drugi telefon, za hitne slučajeve', rod.telefon2, 'type="tel" autocomplete="off"') +
      polje('rmejl', 'Mejl (nije obavezno)', rod.mejl, 'type="email" autocomplete="off" autocapitalize="none"') +
      '</div>' +
      '<div class="kartica"><h2>Saglasnost roditelja</h2>' +
      '<div class="slab">Kako je označeno na papiru. Ako nije označeno ništa, ostavi prazno.</div>' +
      SAGLASNOSTI.map(function (g) {
        var ima = pap.saglasnosti[g.k];
        return '<div class="red dane" data-k="' + g.k + '" role="group" aria-label="' + g.naziv + '"><div class="rast">' + g.naziv +
          (ima ? '<div class="slab">od ' + fmtDatum(ima.datum) + ' · ' + esc(ima.dao) + (ima.izvor === 'link' ? ' (na linku)' : '') + '</div>' : '') + '</div>' +
          '<button class="malo" type="button" data-o="1">DA</button><button class="malo" type="button" data-o="0">NE</button></div>';
      }).join('') +
      polje('potpis', 'Datum potpisa', '', 'type="date" max="' + danas() + '"') +
      (Object.keys(pap.saglasnosti).length ? '<div class="slab">Treba samo ako menjaš neki odgovor. Ostali zadržavaju svoj datum.</div>' : '') +
      '<label for="izvor">Papir</label><select id="izvor">' +
      [['pristupnica', 'Pristupnica'], ['dopuna', 'Posebna saglasnost (strana 2)']].map(function (x) {
        return '<option value="' + x[0] + '"' + (x[0] === izvorPapira ? ' selected' : '') + '>' + x[1] + '</option>';
      }).join('') + '</select></div>' +
      '<div class="kartica"><h2>Lekarski</h2>' +
      polje('pregled', 'Datum pregleda', pap.pregled, 'type="date" max="' + danas() + '"') +
      '<div class="slab" id="lnapomena"></div></div>' +
      '<div class="kartica"><h2>Članstvo</h2>' +
      polje('list', 'List „Upis u klub“ potpisan (datum sa lista)', pap.list, 'type="date" max="' + danas() + '"') +
      polje('upis', 'Datum upisa', pap.upis, 'type="date"') +
      polje('ispis', 'Datum odlaska iz kluba', pap.ispis, 'type="date"') +
      '<div class="slab">Kad dete ode, podaci se brišu najkasnije posle godinu dana.</div></div>' +
      '<div class="greska" id="fgreska" role="alert"></div>' +
      '<div class="dugmad puno razmak"><button class="glavno" id="sacuvaj">Sačuvaj</button></div>';

    function oznaci() {
      app.querySelectorAll('.dane').forEach(function (red) {
        var o = odgovori[red.getAttribute('data-k')];
        red.querySelectorAll('button').forEach(function (b) {
          var izabran = o === (b.getAttribute('data-o') === '1');
          b.setAttribute('aria-pressed', izabran);
        });
      });
      /* datum lekarskog je zdravstveni podatak - bez saglasnosti se ne cuva */
      var sme = odgovori.lekarski === true;
      var polje = app.querySelector('#pregled');
      polje.disabled = !sme;
      if (!sme) polje.value = '';
      app.querySelector('#lnapomena').textContent = sme ? 'Samo datum. Nalaz i dijagnoza se ne upisuju.'
        : 'Upisuje se samo kad je roditelj za „Datum lekarskog“ označio DA.';
    }
    oznaci();

    app.querySelector('#nazad').addEventListener('click', function () { idi('#/igrac/' + id); });
    app.querySelectorAll('.dane button').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.parentNode.getAttribute('data-k'), o = b.getAttribute('data-o') === '1';
        if (odgovori[k] === o) delete odgovori[k]; else odgovori[k] = o;   // drugi dodir skida oznaku
        oznaci();
      });
    });

    app.querySelector('#sacuvaj').addEventListener('click', function () {
      var dugme = this, gde = app.querySelector('#fgreska');
      var novih = SAGLASNOSTI.some(function (g) {
        var pre = pap.saglasnosti[g.k] ? pap.saglasnosti[g.k].dato : undefined;
        return odgovori[g.k] !== undefined && odgovori[g.k] !== pre;
      });
      gde.textContent = !novih ? ''
        : !vrednost('#rime') ? 'Upiši ime roditelja koji je potpisao.'
          : !vrednost('#potpis') ? 'Upiši datum sa papira.' : '';
      if (gde.textContent) return;
      izvorPapira = vrednost('#izvor');
      var saglasnosti = {};
      SAGLASNOSTI.forEach(function (g) { saglasnosti[g.k] = odgovori[g.k] === undefined ? null : odgovori[g.k]; });
      var ispis = vrednost('#ispis');
      dugme.disabled = true;
      dugme.textContent = 'Čuvam…';
      global.Server.upisiPapir(id, {
        roditelj: { ime: vrednost('#rime'), telefon: vrednost('#rtel'), telefon2: vrednost('#rtel2'), mejl: vrednost('#rmejl') },
        saglasnosti: saglasnosti, datum: vrednost('#potpis'), izvor: izvorPapira,
        pregled: vrednost('#pregled'), upis: vrednost('#upis'), ispis: ispis, list: vrednost('#list')
      }).then(function () {
        if (ispis && !p.arhiviran) global.DB.arhivirajIgraca(id, true);
        poruka('Papiri su upisani.');
        if (global.location.hash === '#/papiri/' + id) idi('#/igrac/' + id);
      }, function (e) {
        /* papiri idu pravo u bazu, pa bez mreze ostaje popunjen obrazac */
        gde.textContent = e.vrsta === 'mreza' ? 'Nije sačuvano: nema veze sa serverom. Ostani na ovom ekranu i probaj ponovo.' : 'Nije sačuvano. ' + e.message;
        dugme.disabled = false;
        dugme.textContent = 'Sačuvaj';
      });
    });
  }

  /* ---------- licni link za roditelje ----------

     Umesto papira koji se jure: svaka porodica dobija jedan link, na kom
     roditelj upise podatke za knjigu clanova i odgovori na saglasnosti
     (stranica je na sajtu kluba, elbracobasketball.com/roditelji). Na papiru
     ostaje samo list „Upis u klub“ sa potpisima deteta i roditelja.
     Link vidi i salje samo vlasnik, sa svog telefona: roditelji znaju njegov
     broj, pa poruka ne lici na prevaru, a slanje nista ne kosta. */

  var SAJT_RODITELJI = 'https://elbracobasketball.com/roditelji#';

  function stanjeLinka(l) {
    if (!l) return '<span class="znak">nema linka</span>';
    if (l.popunjen) return '<span class="znak zeleno">popunio ' + fmtDatum(l.popunjen) + '</span>';
    if (l.otvoren) return '<span class="znak zuto">otvorio, nije sačuvao</span>';
    if (l.poslat) return '<span class="znak">poslato ' + fmtDatum(l.poslat) + '</span>';
    return '<span class="znak crveno">nije poslato</span>';
  }

  /* Na vrhu Papira: koliko je porodica stiglo da popuni. */
  function karticaLinkova() {
    if (global.Server.stanje().uloga !== 'vlasnik') return '';
    var deca = clanovi(), popunjeno = 0, poslato = 0;
    deca.forEach(function (p) {
      var l = (global.Server.papir(p.id) || {}).link;
      if (l && l.popunjen) popunjeno++;
      else if (l && (l.poslat || l.otvoren)) poslato++;
    });
    return '<div class="kartica"><h2>Roditelji na linku</h2>' +
      (deca.length ? '<div class="slab">' + popunjeno + ' od ' + deca.length + ' ' + mnozina(deca.length, 'deteta', 'deteta', 'dece') + ' popunjeno' +
        (poslato ? ' · ' + poslato + ' čeka odgovor' : '') + '</div>'
        : '<div class="slab">Još nema dece u bazi. Kreni od uvoza spiska.</div>') +
      '<div class="dugmad puno razmak"><a class="dugme glavno" href="#/linkovi">Linkovi za roditelje</a>' +
      '<a class="dugme" href="#/knjiga">Knjiga članova</a></div></div>';
  }

  /* Broj za sms: link: 064 123 4567 -> +381641234567 */
  function brojZaPoruku(tel) {
    var c = String(tel || '').replace(/[^\d+]/g, '');
    if (c.indexOf('00') === 0) return '+' + c.slice(2);
    if (c.charAt(0) === '0') return '+381' + c.slice(1);
    return c;
  }

  function tekstPoruke(l) {
    var ime = global.Server.stanje().ime || 'trener';
    var deca = (l.deca || []).map(function (x) { return String(x).trim().split(/\s+/)[0]; });
    var ko = deca.length > 1 ? deca.slice(0, -1).join(', ') + ' i ' + deca[deca.length - 1] : (deca[0] || '');
    /* imena se ne menjaju po padezima („za Luku“), pa stoje u svom redu */
    return 'Dobar dan, ovde ' + ime + ' iz SKU Elbraco Basketball. Klub prelazi sa papira na telefon: ' +
      'podatke za evidenciju i saglasnosti za slike sada popunjavate na ovom linku, za nekoliko minuta.\n' +
      (ko ? (deca.length > 1 ? 'Deca: ' : 'Dete: ') + ko + '\n' : '') +
      SAJT_RODITELJI + l.kljuc + '\n' +
      'Link je samo za vašu porodicu, ne prosleđujte ga. Na isti link se vraćate kad god hoćete nešto da promenite.';
  }

  var prikazLinkova = 'svi';
  var linkoviCache = null;   // samo dok je ekran otvoren; ne pamti se na telefonu

  function ekranLinkovi() {
    var s = global.Server.stanje();
    if (s.uloga !== 'vlasnik') { idi('#/papiri'); return; }
    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button><h1>Linkovi za roditelje</h1></div>' +
      '<div class="kartica"><div class="slab">Svaka porodica ima jedan link; braća i sestre su na istom. Šalji ga sa svog telefona — ' +
      'roditelji znaju tvoj broj. Kad roditelj sačuva, ovde piše „popunio“.</div>' +
      '<div class="dugmad puno razmak"><a class="dugme" href="#/uvoz-spiska">Uvezi spisak iz Excela</a></div></div>' +
      '<div id="linkovi"><div class="prazno">Učitavam…</div></div>';
    app.querySelector('#nazad').addEventListener('click', function () { idi('#/papiri'); });
    global.Server.linkovi().then(function (lista) {
      if (global.location.hash !== '#/linkovi') return;
      linkoviCache = lista || [];
      nacrtajLinkove();
    }, function (e) {
      var el = app.querySelector('#linkovi');
      if (el) el.innerHTML = '<div class="greska">Linkovi se ne vide bez veze sa serverom. ' + esc(e.message) + '</div>';
    });
  }

  function nacrtajLinkove() {
    var el = app.querySelector('#linkovi');
    if (!el) return;
    var PRIKAZI = [
      { k: 'svi', t: 'Sve porodice', f: function () { return true; } },
      { k: 'nije', t: 'Nije poslato', f: function (l) { return !l.poslat && !l.otvoren && !l.popunjen; } },
      { k: 'ceka', t: 'Čeka odgovor', f: function (l) { return (l.poslat || l.otvoren) && !l.popunjen; } },
      { k: 'gotovo', t: 'Popunjeno', f: function (l) { return !!l.popunjen; } }
    ];
    var prikaz = PRIKAZI.filter(function (x) { return x.k === prikazLinkova; })[0] || PRIKAZI[0];
    var lista = linkoviCache.filter(prikaz.f).sort(function (a, b) { return (a.ime || '').localeCompare(b.ime || '', 'sr-Latn'); });
    if (!linkoviCache.length) {
      el.innerHTML = '<div class="prazno">Nema nijednog roditelja. Uvezi spisak ili upiši roditelja u papire deteta.</div>';
      return;
    }
    el.innerHTML =
      '<label for="lprikaz">Prikaži</label><select id="lprikaz">' + PRIKAZI.map(function (x) {
        var n = linkoviCache.filter(x.f).length;
        return '<option value="' + x.k + '"' + (x === prikaz ? ' selected' : '') + '>' + x.t + ' (' + n + ')</option>';
      }).join('') + '</select>' +
      (lista.length ? lista.map(function (l) {
        var broj = brojZaPoruku(l.telefon);
        var i = linkoviCache.indexOf(l);
        return '<div class="kartica razmak">' +
          '<div class="red"><div class="rast"><b>' + esc(l.ime) + '</b>' +
          '<div class="slab">' + esc((l.deca || []).join(', ') || 'bez dece') + (l.telefon ? ' · ' + esc(l.telefon) : '') + '</div></div>' +
          stanjeLinka(l) + '</div>' +
          '<div class="dugmad puno razmak">' +
          (broj ? '<a class="dugme glavno" data-salji="' + i + '" href="sms:' + esc(broj) + '?&body=' + encodeURIComponent(tekstPoruke(l)) + '">SMS</a>' : '') +
          (navigator.share ? '<button data-podeli="' + i + '">Viber…</button>' : '') +
          '<button data-kopiraj="' + i + '">Kopiraj poruku</button></div>' +
          '<div class="dugmad razmak"><button class="tiho malo" data-novi="' + i + '">Nov link (stari prestaje da radi)</button></div>' +
          '</div>';
      }).join('') : '<div class="prazno">Nema porodica za ovaj izbor.</div>');

    function poslato(l) {
      if (l.poslat) return;
      l.poslat = new Date().toISOString();
      global.Server.linkPoslat(l.roditelj).catch(function () { /* nije bitno: zna se i kad roditelj otvori */ });
      global.setTimeout(nacrtajLinkove, 400);
    }
    el.querySelector('#lprikaz').addEventListener('change', function (e) { prikazLinkova = e.target.value; nacrtajLinkove(); });
    el.querySelectorAll('[data-salji]').forEach(function (a) {
      a.addEventListener('click', function () { poslato(linkoviCache[a.getAttribute('data-salji')]); });
    });
    el.querySelectorAll('[data-podeli]').forEach(function (b) {
      b.addEventListener('click', function () {
        var l = linkoviCache[b.getAttribute('data-podeli')];
        navigator.share({ text: tekstPoruke(l) }).then(function () { poslato(l); }, function () { /* odustao */ });
      });
    });
    el.querySelectorAll('[data-kopiraj]').forEach(function (b) {
      b.addEventListener('click', function () {
        var l = linkoviCache[b.getAttribute('data-kopiraj')];
        var ok = function () { poruka('Poruka je kopirana. Nalepi je u Viber.'); poslato(l); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(tekstPoruke(l)).then(ok, function () { global.prompt('Kopiraj poruku:', tekstPoruke(l)); });
        } else {
          global.prompt('Kopiraj poruku:', tekstPoruke(l));
        }
      });
    });
    el.querySelectorAll('[data-novi]').forEach(function (b) {
      b.addEventListener('click', function () {
        var l = linkoviCache[b.getAttribute('data-novi')];
        pitaj('Nov link za ' + l.ime + '? Stari prestaje da radi.', [
          { tekst: 'Napravi nov link', vrednost: true, klasa: 'opasno' }
        ]).then(function (da) {
          if (!da) return;
          global.Server.noviLink(l.roditelj).then(function () {
            poruka('Nov link je napravljen. Pošalji ga ponovo.');
            ekranLinkovi();
          }, function (e) { global.alert('Nije napravljen. ' + e.message); });
        });
      });
    });
  }

  /* Datum iz Excela: 11.4.2014, 11.04.2014., 11/04/2014 ili 2014-04-11. */
  function datumIzSpiska(t) {
    t = String(t || '').trim();
    if (!t) return '';
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    var d = m ? [m[1], m[2], m[3]] : null;
    m = /^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})\.?$/.exec(t);
    if (m) d = [m[3], m[2], m[1]];
    if (!d) return null;
    var iso = d[0] + '-' + pad(Number(d[1])) + '-' + pad(Number(d[2]));
    var x = new Date(iso + 'T12:00:00');
    if (isNaN(x.getTime()) || x.getMonth() + 1 !== Number(d[1]) || iso > danas()) return null;
    return iso;
  }

  /* Redovi nalepljeni iz Excela (odvojeni tabom), ili iz CSV-a (; ili ,).
     Kolone: dete, datum rodjenja, grupa, roditelj, telefon. */
  function procitajSpisak(tekst) {
    var out = { redovi: [], greske: [], bezRoditelja: 0 };
    String(tekst || '').split(/\r?\n/).forEach(function (linija, n) {
      if (!linija.trim()) return;
      var sep = linija.indexOf('\t') >= 0 ? '\t' : linija.indexOf(';') >= 0 ? ';' : ',';
      var k = linija.split(sep).map(function (c) { return c.trim().replace(/^"(.*)"$/, '$1').trim(); });
      if (n === 0 && /ime/i.test(k[0]) && !/\d/.test(linija)) return;   // naslovni red
      var red = { ime: k[0] || '', datumRodjenja: datumIzSpiska(k[1]), grupa: k[2] || '', roditelj: k[3] || '', telefon: k[4] || '' };
      var razlog = !red.ime ? 'nema imena deteta' : red.datumRodjenja === null ? 'datum rođenja „' + k[1] + '“ nije jasan' : '';
      if (razlog) { out.greske.push({ red: n + 1, tekst: linija, razlog: razlog }); return; }
      if (!red.roditelj || !red.telefon) out.bezRoditelja++;
      out.redovi.push(red);
    });
    return out;
  }

  function ekranUvozSpiska() {
    if (global.Server.stanje().uloga !== 'vlasnik') { idi('#/papiri'); return; }
    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button><h1>Uvoz spiska</h1></div>' +
      '<div class="kartica uputstvo"><ol>' +
      '<li>U Excelu označi redove sa decom i kopiraj ih. Kolone redom: <b>ime i prezime deteta · datum rođenja · grupa · ' +
      'ime i prezime roditelja · telefon roditelja</b>.</li>' +
      '<li>Nalepi ih ovde i proveri pregled ispod.</li>' +
      '<li>Dete koje je već u evidenciji se ne duplira. Isti telefon je isti roditelj: braća i sestre dobijaju jedan link.</li>' +
      '</ol></div>' +
      '<label for="spisak">Spisak</label><textarea id="spisak" rows="8" placeholder="Luka Lukić&#9;11.4.2014&#9;pioniri&#9;Vesna Lukić&#9;064 123 4567"></textarea>' +
      '<div id="pregled"></div>' +
      '<div class="dugmad puno razmak"><button class="glavno" id="uvezi" disabled>Uvezi</button></div>';
    var procitano = { redovi: [], greske: [] };
    function pregled() {
      procitano = procitajSpisak(vrednost('#spisak'));
      var dugme = app.querySelector('#uvezi');
      dugme.disabled = !procitano.redovi.length;
      dugme.textContent = procitano.redovi.length ? 'Uvezi ' + procitano.redovi.length + ' ' + mnozina(procitano.redovi.length, 'dete', 'deteta', 'dece') : 'Uvezi';
      app.querySelector('#pregled').innerHTML =
        (procitano.greske.length ? '<div class="kartica opomena-kopija razmak"><b>Ovi redovi se preskaču</b>' +
          procitano.greske.map(function (g) {
            return '<div class="slab" style="margin-top:6px">' + g.red + '. red: ' + esc(g.razlog) + '</div>';
          }).join('') + '</div>' : '') +
        (procitano.bezRoditelja ? '<div class="slab razmak">' + procitano.bezRoditelja + ' ' +
          mnozina(procitano.bezRoditelja, 'dete nema', 'deteta nemaju', 'dece nema') + ' roditelja ili telefon: ući će u evidenciju, ali bez linka.</div>' : '') +
        (procitano.redovi.length ? '<div class="kartica razmak" style="overflow-x:auto"><table class="tabela">' +
          '<tr><th>Dete</th><th>Rođeno</th><th>Grupa</th><th>Roditelj</th><th>Telefon</th></tr>' +
          procitano.redovi.map(function (r) {
            return '<tr><td>' + esc(r.ime) + '</td><td>' + (r.datumRodjenja ? fmtDatum(r.datumRodjenja) : '<span class="slab">–</span>') +
              '</td><td>' + esc(r.grupa) + '</td><td>' + esc(r.roditelj) + '</td><td>' + esc(r.telefon) + '</td></tr>';
          }).join('') + '</table></div>' : '');
    }
    app.querySelector('#nazad').addEventListener('click', function () { idi('#/linkovi'); });
    app.querySelector('#spisak').addEventListener('input', pregled);
    app.querySelector('#uvezi').addEventListener('click', function () {
      var dugme = this;
      dugme.disabled = true;
      dugme.textContent = 'Uvozim…';
      global.Server.uveziSpisak(procitano.redovi).then(function (o) {
        poruka('Uvezeno: ' + o.novih + ' novo, ' + o.postojecih + ' već postoji; roditelja novih ' + o.roditelja + '.');
        idi('#/linkovi');
      }, function (e) {
        dugme.disabled = false;
        dugme.textContent = 'Uvezi';
        global.alert('Spisak nije uvezen. ' + e.message);
      });
    });
  }

  /* Knjiga clanova (Zakon o sportu, cl. 49): za stampu ili Excel. Ne pamti se
     na telefonu; svaki put se trazi od baze. */
  function ekranKnjiga() {
    if (global.Server.stanje().uloga !== 'vlasnik') { idi('#/papiri'); return; }
    app.innerHTML =
      '<div class="zaglavlje bez-stampe"><button class="tiho" id="nazad">‹ Nazad</button><h1>Knjiga članova</h1></div>' +
      '<div class="slab bez-stampe">Ono što zakon traži za knjigu članova. Podatke upisuju roditelji na svom linku; vidi ih samo vlasnik, ' +
      'a na telefonu se ne čuvaju.</div>' +
      '<div id="knjiga"><div class="prazno">Učitavam…</div></div>';
    app.querySelector('#nazad').addEventListener('click', function () { idi('#/papiri'); });
    global.Server.knjiga().then(function (lista) {
      var el = app.querySelector('#knjiga');
      if (!el || global.location.hash !== '#/knjiga') return;
      lista = (lista || []).slice().sort(function (a, b) {
        return (a.upis || '9999').localeCompare(b.upis || '9999') || (a.ime || '').localeCompare(b.ime || '', 'sr-Latn');
      });
      var fali = lista.filter(function (x) { return !x.prebivaliste; }).length;
      function adresa(x) { return [x.prebivaliste, x.boraviste ? 'živi: ' + x.boraviste : ''].filter(Boolean).join('; '); }
      var KOLONE = [
        ['Ime i prezime', function (x) { return x.ime; }],
        ['Ime oca', function (x) { return x.imeOca; }],
        ['Datum rođenja', function (x) { return fmtDatum(x.datumRodjenja); }],
        ['Državljanstvo', function (x) { return x.drzavljanstvo; }],
        ['Lični dokument', function (x) { return x.dokument; }],
        ['Prebivalište i boravište', adresa],
        ['Kontakt', function (x) { return x.kontakt; }],
        ['Učlanjen', function (x) { return fmtDatum(x.upis); }],
        ['Prestanak', function (x) { return fmtDatum(x.ispis); }]
      ];
      el.innerHTML =
        '<div class="slab bez-stampe razmak">' + lista.length + ' ' + mnozina(lista.length, 'član', 'člana', 'članova') +
        (fali ? ' · ' + fali + ' bez podataka sa linka' : '') + '</div>' +
        '<div class="dugmad puno razmak bez-stampe"><button id="stampaj">Štampaj</button><button id="kcsv">Preuzmi za Excel</button></div>' +
        '<div class="kartica razmak" style="overflow-x:auto"><table class="tabela knjiga">' +
        '<tr><th>Rb.</th>' + KOLONE.map(function (k) { return '<th>' + k[0] + '</th>'; }).join('') + '</tr>' +
        lista.map(function (x, i) {
          return '<tr><td>' + (i + 1) + '.</td>' + KOLONE.map(function (k) {
            var v = k[1](x);
            return '<td>' + (v ? esc(v) : '<span class="slab">–</span>') + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</table></div>';
      el.querySelector('#stampaj').addEventListener('click', function () { global.print(); });
      el.querySelector('#kcsv').addEventListener('click', function () {
        var redovi = [['Rb.'].concat(KOLONE.map(function (k) { return k[0]; }))].concat(lista.map(function (x, i) {
          return [i + 1].concat(KOLONE.map(function (k) { return k[1](x) || ''; }));
        }));
        if (preuzmi('knjiga-clanova-' + danas() + '.csv', '﻿' + global.DB.uCsv(redovi), 'text/csv')) poruka('Preuzeto.');
      });
    }, function (e) {
      var el = app.querySelector('#knjiga');
      if (el) el.innerHTML = '<div class="greska">Knjiga se ne vidi bez veze sa serverom. ' + esc(e.message) + '</div>';
    });
  }

  /* Red sa podacima igraca: uz osnovno stoji i poslednje merenje tela. */
  function zaglavljeIgraca(p, god) {
    var zadnje = global.DB.poslednjeMerenje(p.id);
    var mere = zadnje && zadnje.vrednosti ? zadnje.vrednosti : {};
    var v = global.Testovi.vrsta('mere');
    var delovi = [
      p.broj ? 'broj ' + esc(p.broj) : '',
      esc(p.grupa),
      god != null ? god + ' god.' : '',
      p.visina ? esc(p.visina) + ' cm' : '',
      p.tezina ? esc(p.tezina) + ' kg' : ''
    ];
    v.polja.forEach(function (f) {
      if (v.uIgraca && v.uIgraca[f.kljuc]) return;        // visina i tezina vec stoje gore
      if (mere[f.kljuc] == null) return;
      delovi.push(esc(f.naziv.toLowerCase()) + ' ' + global.Testovi.broj(Number(mere[f.kljuc]), f.decimala) + ' ' + esc(f.jedinica));
    });
    return delovi.filter(Boolean).join(' · ') +
      (zadnje ? '<div class="slab" style="margin-top:4px">mereno ' + fmtDatum(zadnje.datum) + '</div>' : '');
  }

  /* Rezultati razvrstani po vrsti testa, redom kojim su poslednji put radjeni. */
  function poVrstama(rez) {
    var red = {}, redosled = [];
    rez.forEach(function (r) {
      var v = r.vrsta || 'beep';
      if (!red[v]) { red[v] = []; redosled.push(v); }
      red[v].push(r);
    });
    return redosled.map(function (v) {
      return { vrsta: global.Testovi.vrsta(v), rez: red[v] };
    });
  }

  /* Gde igrac stoji u svojoj grupi. Ovo nije percentil i ne predstavlja se
     kao takav - poredi se sa onim sto je u evidenciji, i tako i pise. */
  function redPoredjenja(igracId, v) {
    if (!igracId) return '';
    var p = global.Uporedi.zaIgraca(igracId, v.id);
    if (!p || p.od < 3) return '';
    return '<div class="poredjenje">' +
      '<b>' + p.rang + '. od ' + p.od + '</b> u grupi ' + esc(p.grupa || 'bez grupe') +
      '<div class="slab">' + [esc(global.Uporedi.opisProseka(p)), 'poslednjih godinu dana',
        v.nacini.length > 1 ? 'mereno: ' + esc(p.nacin.naziv) : '']
        .filter(Boolean).join(' · ') + '</div>' +
      '</div>';
  }

  function karticaVrste(g) {
    var v = g.vrsta, rez = g.rez;
    var najbolji = v.poredi ? rez.reduce(function (a, r) {
      return global.Testovi.bolji(v, v.glavna(r), a ? v.glavna(a) : null) ? r : a;
    }, null) : null;
    var zadnji = rez[rez.length - 1];
    var pomak = null;
    if (rez.length > 1) {
      var a = v.glavna(rez[rez.length - 1]), b = v.glavna(rez[rez.length - 2]);
      if (a != null && b != null) pomak = a - b;
    }
    var napredak = pomak == null ? null
      : (pomak === 0 ? 'isto kao prošli put'
        : (global.Testovi.bolji(v, v.glavna(rez[rez.length - 1]), v.glavna(rez[rez.length - 2])) ? 'bolje' : 'slabije') +
          ' za ' + global.Testovi.broj(Math.abs(pomak), v.decimala || 0) + (v.jedinica ? ' ' + v.jedinica : ''));

    return '<div class="kartica g-' + v.kljucGrupe + '"><h2>' + esc(v.naziv) + '</h2>' +
      '<div class="red" style="text-align:center">' +
      (najbolji ? '<div class="rast"><div class="krupno">' + esc(v.prikaz(najbolji)) + '</div><div class="slab">najbolje</div></div>' : '') +
      '<div class="rast"><div class="krupno">' + esc(v.prikaz(zadnji)) + '</div><div class="slab">poslednje</div></div>' +
      '<div class="rast"><div class="krupno">' + rez.length + '</div><div class="slab">' +
      mnozina(rez.length, 'merenje', 'merenja', 'merenja') + '</div></div>' +
      '</div>' +
      (napredak ? '<div class="sredina slab" style="margin-top:8px">u odnosu na prethodni: <b>' + esc(napredak) + '</b></div>' : '') +
      redPoredjenja(rez[0] ? rez[0].igracId : null, v) +
      grafikon(rez, v) +
      /* U kartonu stoji samo rezultat - sve kolone tog testa su jedan dodir
         dalje, na ekranu testiranja, i ovde bi pobegle sa telefona. */
      '<table class="tabela razmak">' +
      '<tr><th>Datum</th><th>Testiranje</th><th class="broj">Rezultat</th></tr>' +
      rez.slice().reverse().map(function (r) {
        return '<tr><td>' + fmtDatum(r.datum) + '</td>' +
          '<td class="skraceno"><a href="#/test/' + esc(r.testId) + '">' + esc(r.naziv || 'test') + '</a>' +
          (r.status && r.status !== 'zavrsio' ? '<div class="slab">' + esc(statusTekst(r.status)) + '</div>' : '') + '</td>' +
          '<td class="broj"><b>' + esc(v.prikaz(r)) + '</b></td>' +
          '</tr>';
      }).join('') +
      '</table></div>';
  }

  /* Napredak kroz vreme - vrednost i smer zavise od vrste testa. */
  function grafikon(rez, v) {
    var vrednosti = rez.map(function (x) { return v.glavna(x); });
    var ima = vrednosti.filter(function (x) { return x != null; });
    if (ima.length < 2) return '<div class="slab sredina">Grafikon se crta od drugog merenja.</div>';

    var w = 600, h = 230, l = 54, r = 16, t = 18, b = 38;
    var min = Math.min.apply(null, ima), max = Math.max.apply(null, ima);
    if (max === min) { max = min + 1; min = Math.max(0, min - 1); }
    var raspon = max - min;
    min = Math.max(0, min - raspon * 0.18);
    max = max + raspon * 0.18;

    function uY(vrednost) {
      return t + (h - t - b) * (1 - (vrednost - min) / (max - min));
    }
    var tacke = rez.map(function (x, i) {
      var vred = v.glavna(x);
      return {
        x: l + i * (w - l - r) / (rez.length - 1),
        y: uY(vred == null ? min : vred),
        vrednost: vred,
        zapis: x
      };
    }).filter(function (p) { return p.vrednost != null; });

    var linija = tacke.map(function (p) { return p.x + ',' + p.y; }).join(' ');
    var dno = h - b;
    var punjenje = 'M' + tacke[0].x + ',' + dno + ' L' + linija.split(' ').join(' L') + ' L' + tacke[tacke.length - 1].x + ',' + dno + ' Z';
    var zadnja = tacke[tacke.length - 1];
    var prva = tacke[0];

    /* tri vodoravne linije: dno, sredina, vrh - da se visina moze proceniti */
    var mreza = [0, 0.5, 1].map(function (deo) {
      var vrednost = min + (max - min) * deo;
      var y = uY(vrednost);
      return '<line class="mreza" x1="' + l + '" y1="' + y + '" x2="' + (w - r) + '" y2="' + y + '"/>' +
        '<text class="osa-broj" x="' + (l - 8) + '" y="' + (y + 4) + '" text-anchor="end">' +
        esc(v.osa ? v.osa(vrednost) : global.Testovi.broj(vrednost, v.decimala || 0)) + '</text>';
    }).join('');

    return '<svg class="grafikon" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="xMidYMid meet"' +
      ' role="img" aria-label="Napredak kroz vreme, poslednje: ' + esc(v.prikaz(zadnja.zapis)) + '">' +
      mreza +
      '<path class="punjenje" d="' + punjenje + '"/>' +
      '<polyline class="linija" points="' + linija + '"/>' +
      tacke.map(function (p) {
        return '<circle class="tacka" cx="' + p.x + '" cy="' + p.y + '" r="4"/>';
      }).join('') +
      '<circle class="tacka zadnja" cx="' + zadnja.x + '" cy="' + zadnja.y + '" r="7"/>' +
      '<text class="vrednost" x="' + zadnja.x + '" y="' + (zadnja.y - 14) + '" text-anchor="end">' +
      esc(v.prikaz(zadnja.zapis)) + '</text>' +
      '<text class="datum" x="' + prva.x + '" y="' + (h - 10) + '">' + fmtDatum(rez[0].datum) + '</text>' +
      '<text class="datum" x="' + (w - r) + '" y="' + (h - 10) + '" text-anchor="end">' +
      fmtDatum(rez[rez.length - 1].datum) + '</text>' +
      '</svg>' +
      '<div class="slab sredina">' + esc(v.naziv) + (v.jedinica ? ' · ' + esc(v.jedinica) : '') +
      (v.boljeJe === 'manje' ? ' · niže je bolje' : '') + '</div>';
  }

  /* ---------- priprema testa ---------- */

  var izabrani = {};      // igracId -> true
  var pripremaGrupa = '';

  function ekranPriprema() {
    var pod = global.DB.podesavanja();
    var svi = global.DB.igraci(false);
    var grupe = global.DB.grupe();
    var lista = svi.filter(function (p) { return !pripremaGrupa || p.grupa === pripremaGrupa; });
    var brojIzabranih = Object.keys(izabrani).filter(function (k) { return izabrani[k]; }).length;
    var tok = global.DB.ucitajTok();

    app.innerHTML =
      '<div class="zaglavlje"><h1>Novi test</h1></div>' +
      (tok && tok.status !== 'gotovo' ?
        '<div class="kartica"><b>Započet test koji nije završen</b>' +
        '<div class="slab">' + esc(tok.naziv || 'bez naziva') + ' · ' + fmtDatumVreme(tok.datum) +
        ' · ' + (tok.ucesnici || []).length + ' učesnika</div>' +
        '<div class="dugmad puno razmak"><button class="glavno" id="nastaviTok">Nastavi</button>' +
        '<button id="odbaciTok">Odbaci</button></div></div>' : '') +
      '<div class="kartica">' +
      '<label for="naziv">Naziv testiranja</label>' +
      '<input id="naziv" value="Beep test ' + fmtDatum(new Date().toISOString()) + '">' +
      '<label for="datum">Datum</label><input id="datum" type="date" value="' + danas() + '">' +
      '<label for="lokacija">Mesto</label><input id="lokacija" placeholder="npr. sala, teren">' +
      '<label for="beleska">Beleška</label><textarea id="beleska" placeholder="uslovi, podloga, sastav ekipe…"></textarea>' +
      '</div>' +
      '<div class="kartica">' +
      '<div class="red"><div class="rast"><h2 style="margin:0">Učesnici</h2>' +
      '<div class="slab" id="brojac">izabrano: ' + brojIzabranih + '</div></div>' +
      '<button class="malo" id="sve">Svi</button><button class="malo" id="nijedan">Nijedan</button></div>' +
      (grupe.length ? '<label for="pgrupa">Grupa</label><select id="pgrupa">' +
        '<option value="">— sve grupe —</option>' +
        grupe.map(function (g) {
          return '<option value="' + esc(g) + '"' + (g === pripremaGrupa ? ' selected' : '') + '>' + esc(g) + '</option>';
        }).join('') + '</select>' : '') +
      '<div class="izbor razmak">' +
      (lista.length ? lista.map(function (p) {
        return '<div class="stavka' + (izabrani[p.id] ? ' cekirana' : '') + '" data-id="' + esc(p.id) + '">' +
          '<input type="checkbox" ' + (izabrani[p.id] ? 'checked' : '') + ' tabindex="-1">' +
          '<div class="rast skraceno"><b>' + esc(p.ime) + '</b>' +
          (p.broj ? ' <span class="slab">#' + esc(p.broj) + '</span>' : '') + '</div></div>';
      }).join('') : '<div class="prazno">Nema igrača. Prvo ih dodaj u delu <b>Igrači</b>.</div>') +
      '</div></div>' +
      '<div class="kartica"><h2>Protokol</h2>' +
      '<div class="slab">20 m, ' + P.TOTAL_SHUTTLES + ' deonica, najviše ' + fmtVreme(P.TOTAL_TIME) + ' min trčanja.</div>' +
      '<label class="red" style="margin-top:10px;gap:8px"><input type="checkbox" id="opomena"' + (pod.opomena ? ' checked' : '') + '>' +
      '<span>Prvi promašaj je opomena, drugi je ispadanje</span></label>' +
      '<label class="red" style="gap:8px"><input type="checkbox" id="najava"' + (pod.najava ? ' checked' : '') + '>' +
      '<span>Govorna najava nivoa</span></label>' +
      '<label for="odbroj">Odbrojavanje pre starta</label>' +
      '<select id="odbroj">' + [0, 3, 5, 10].map(function (n) {
        return '<option value="' + n + '"' + (n === pod.odbrojavanje ? ' selected' : '') + '>' + (n === 0 ? 'bez odbrojavanja' : n + ' s') + '</option>';
      }).join('') + '</select>' +
      '<div class="dugmad razmak"><button class="malo" id="proba">Proba zvuka</button></div>' +
      '</div>' +
      '<div class="dugmad puno razmak"><button class="glavno" id="start"' + (brojIzabranih ? '' : ' disabled') + '>' +
      'Pokreni test (' + brojIzabranih + ')</button></div>';

    var pg = app.querySelector('#pgrupa');
    if (pg) pg.addEventListener('change', function (e) { pripremaGrupa = e.target.value; ekranPriprema(); });

    app.querySelector('.izbor').addEventListener('click', function (e) {
      var s = e.target.closest('.stavka');
      if (!s) return;
      var id = s.getAttribute('data-id');
      izabrani[id] = !izabrani[id];
      s.classList.toggle('cekirana', !!izabrani[id]);
      s.querySelector('input').checked = !!izabrani[id];
      osveziBrojac();
    });

    function osveziBrojac() {
      var n = Object.keys(izabrani).filter(function (k) { return izabrani[k]; }).length;
      app.querySelector('#brojac').textContent = 'izabrano: ' + n;
      var s = app.querySelector('#start');
      s.disabled = n === 0;
      s.textContent = 'Pokreni test (' + n + ')';
    }

    app.querySelector('#sve').addEventListener('click', function () {
      lista.forEach(function (p) { izabrani[p.id] = true; });
      ekranPriprema();
    });
    app.querySelector('#nijedan').addEventListener('click', function () {
      izabrani = {};
      ekranPriprema();
    });
    app.querySelector('#proba').addEventListener('click', function () { global.Zvuk.proba(); });

    ['opomena', 'najava'].forEach(function (k) {
      app.querySelector('#' + k).addEventListener('change', function (e) { global.DB.postavi(k, e.target.checked); });
    });
    app.querySelector('#odbroj').addEventListener('change', function (e) {
      global.DB.postavi('odbrojavanje', parseInt(e.target.value, 10));
    });

    if (tok && tok.status !== 'gotovo') {
      app.querySelector('#nastaviTok').addEventListener('click', function () {
        global.Zvuk.otkljucaj();
        run = global.Run.izToka(tok, { onPromena: osveziTok, onKraj: krajTesta });
        idi('#/tok');
      });
      app.querySelector('#odbaciTok').addEventListener('click', function () {
        if (!global.confirm('Odbaciti započeti test i njegove oznake?')) return;
        global.DB.obrisiTok();
        ekranPriprema();
      });
    }

    app.querySelector('#start').addEventListener('click', function () {
      var ids = Object.keys(izabrani).filter(function (k) { return izabrani[k]; });
      if (!ids.length) return;
      var datum = vrednost('#datum') || danas();
      var ucesnici = ids.map(function (id) {
        var p = global.DB.igrac(id);
        return {
          igracId: id,
          ime: p ? p.ime : '(nepoznat)',
          broj: p ? p.broj : '',
          grupa: p ? p.grupa : '',
          godine: global.DB.godine(p, datum)
        };
      });
      global.Zvuk.otkljucaj();
      run = new global.Run({
        naziv: vrednost('#naziv'),
        datum: new Date(datum + 'T' + new Date().toTimeString().slice(0, 8)).toISOString(),
        lokacija: vrednost('#lokacija'),
        beleska: vrednost('#beleska'),
        opomena: app.querySelector('#opomena').checked,
        najava: app.querySelector('#najava').checked,
        odbrojavanje: parseInt(app.querySelector('#odbroj').value, 10),
        ucesnici: ucesnici,
        onPromena: osveziTok,
        onKraj: krajTesta
      });
      idi('#/tok');
      run.start();
      drziEkran();
    });
  }

  /* ---------- ekran testiranja ---------- */

  var plocice = {};   // igracId -> element

  function ekranTok() {
    if (!run) { idi('#/novi'); return; }
    plocice = {};
    app.innerHTML =
      '<div class="tok">' +
      '<div class="vrh">' +
      '<div class="brojevi">' +
      '<div><div class="nivo" id="tNivo">1.1</div>' +
      '<div class="natpis">nivo.deonica</div></div>' +
      '<div class="rast"><div class="sat" id="tSat">00:00</div>' +
      '<div class="slab" id="tInfo"></div></div>' +
      '<div class="utrci"><div class="krupno" id="tUTrci">0</div>' +
      '<div class="natpis">u trci</div></div>' +
      '</div>' +
      '<div class="napredak" id="tNapredak"><i></i></div>' +
      '</div>' +
      '<div class="plocice" id="tPlocice"></div>' +
      '<div class="dno">' +
      '<button id="tPauza">Pauza</button>' +
      '<button class="opasno" id="tZavrsi">Završi test</button>' +
      '</div></div>' +
      '<div class="odbrojavanje" id="tOdbroj" style="display:none"><div class="broj">5</div><div>Pripremi se</div></div>';

    var grid = app.querySelector('#tPlocice');
    if (run.ucesnici.length > 12) grid.classList.add('gusto');
    run.ucesnici.forEach(function (u) {
      var d = document.createElement('div');
      d.className = 'plocica';
      d.setAttribute('data-id', u.igracId);
      grid.appendChild(d);
      plocice[u.igracId] = d;
    });

    postaviDodire(grid);

    app.querySelector('#tPauza').addEventListener('click', function () {
      if (run.status === 'pauza') { run.nastavi(); drziEkran(); }
      else { run.pauza(); pustiEkran(); }
      osveziTok();
    });
    app.querySelector('#tZavrsi').addEventListener('click', function () {
      if (run.status !== 'gotovo' && !global.confirm('Završiti test? Igrači koji još trče dobijaju trenutni rezultat.')) return;
      run.zavrsi('rucno');
    });

    osveziTok();
  }

  function postaviDodire(grid) {
    var drzanje = null;
    var dugoDrzano = false;

    grid.addEventListener('pointerdown', function (e) {
      var pl = e.target.closest('.plocica');
      if (!pl || e.target.closest('button')) return;
      dugoDrzano = false;
      var id = pl.getAttribute('data-id');
      drzanje = global.setTimeout(function () {
        dugoDrzano = true;
        meni(id);
      }, 550);
    });

    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
      grid.addEventListener(ev, function () {
        if (drzanje) { global.clearTimeout(drzanje); drzanje = null; }
      });
    });

    grid.addEventListener('click', function (e) {
      var pl = e.target.closest('.plocica');
      if (!pl) return;
      var id = pl.getAttribute('data-id');
      var dugme = e.target.closest('button');
      if (dugme) {
        var akcija = dugme.getAttribute('data-akcija');
        if (akcija === 'vrati') run.vrati(id);
        else if (akcija === 'stigao') run.skiniOpomenu(id);
        return;
      }
      if (dugoDrzano) { dugoDrzano = false; return; }
      run.oznaci(id);
    });
  }

  function meni(igracId) {
    var u = null;
    run.ucesnici.forEach(function (x) { if (x.igracId === igracId) u = x; });
    if (!u) return;
    pitaj(u.ime, [
      { tekst: 'Odustao', vrednost: 'odustao' },
      { tekst: 'Povreda', vrednost: 'povreda' },
      { tekst: 'Vrati u trku', vrednost: 'vrati', klasa: 'glavno' }
    ]).then(function (izbor) {
      if (!izbor) return;
      if (izbor === 'vrati') run.vrati(igracId);
      else run.prekini(igracId, izbor);
    });
  }

  function osveziTok() {
    if ((global.location.hash || '') !== '#/tok' || !run) return;
    var t = run.proteklo();
    var sh = run.trenutna();
    var zavrseno = run.zavrsenoDeonica();

    var nivoEl = app.querySelector('#tNivo');
    if (!nivoEl) return;
    nivoEl.textContent = P.fmtLevel(sh.level, sh.shuttle);
    app.querySelector('#tSat').textContent = fmtVreme(Math.max(0, t)) + ' / ' + fmtVreme(P.TOTAL_TIME);
    var aktivnih = run.aktivni().length;
    app.querySelector('#tInfo').textContent =
      sh.speed.toFixed(1) + ' km/h · ' + zavrseno + ' ' + mnozina(zavrseno, 'deonica', 'deonice', 'deonica');
    var uTrci = app.querySelector('#tUTrci');
    if (uTrci) uTrci.textContent = aktivnih + '/' + run.ucesnici.length;

    var napredak = app.querySelector('#tNapredak');
    var udeo = t < 0 ? 0 : Math.min(1, Math.max(0, (t - sh.startAt) / sh.duration));
    napredak.firstElementChild.style.width = (udeo * 100).toFixed(1) + '%';
    napredak.classList.toggle('uskoro', t > 0 && (sh.endAt - t) < 1.5);

    var odbroj = app.querySelector('#tOdbroj');
    var doNastavka = run.doNastavka();
    if (run.status === 'odbrojavanje' && t < 0) {
      odbroj.style.display = '';
      odbroj.classList.remove('nastavak');
      odbroj.firstElementChild.textContent = Math.max(1, Math.ceil(-t));
      odbroj.lastElementChild.textContent = 'Pripremi se';
    } else if (doNastavka != null) {
      // pred nastavak broj se vidi sa linije, ali ne pokriva plocice
      odbroj.style.display = '';
      odbroj.classList.add('nastavak');
      odbroj.firstElementChild.textContent = Math.max(1, Math.ceil(doNastavka));
      odbroj.lastElementChild.textContent = 'Nastavak';
    } else {
      odbroj.style.display = 'none';
      odbroj.classList.remove('nastavak');
    }

    var pauzaDugme = app.querySelector('#tPauza');
    pauzaDugme.textContent = run.status === 'pauza' ? 'Nastavi' : 'Pauza';
    pauzaDugme.classList.toggle('glavno', run.status === 'pauza');

    run.ucesnici.forEach(function (u) {
      var el = plocice[u.igracId];
      if (!el) return;
      var klasa = 'plocica ' + u.status;
      if (el.className !== klasa) el.className = klasa;
      var prikaz;
      if (u.status === 'aktivan') {
        prikaz = '<div class="rez">' + P.fmtLevel(sh.level, sh.shuttle) + '</div>';
      } else if (u.status === 'opomena') {
        var ls = P.toLevelShuttle(u.opomenaNa == null ? zavrseno : u.opomenaNa);
        prikaz = '<div class="rez">' + P.fmtLevel(ls.level, ls.shuttle) + '</div>' +
          '<div class="stanje">opomena</div>' +
          '<div class="podnozje"><button class="malo" data-akcija="stigao">✓ stigao</button></div>';
      } else {
        var lz = P.toLevelShuttle(u.zavrseno == null ? 0 : u.zavrseno);
        prikaz = '<div class="rez">' + P.fmtLevel(lz.level, lz.shuttle) + '</div>' +
          '<div class="podnozje"><span class="dres">' + esc(statusTekst(u.status)) + '</span>' +
          '<button class="malo" data-akcija="vrati" title="vrati u trku">↺</button></div>';
      }
      var html = (u.broj ? '<div class="dres">#' + esc(u.broj) + '</div>' : '') +
        '<div class="ime">' + esc(kratkoIme(u.ime)) + '</div>' + prikaz;
      if (el.getAttribute('data-html') !== html) {
        el.innerHTML = html;
        el.setAttribute('data-html', html);
      }
    });
  }

  function krajTesta() {
    pustiEkran();
    nacrt = {
      id: run.id,
      naziv: run.naziv,
      datum: run.datum,
      lokacija: run.lokacija,
      beleska: run.beleska,
      protokol: '20m MSFT',
      rezultati: run.rezultati()
    };
    idi('#/sazetak');
  }

  /* ---------- sazetak pre cuvanja ---------- */

  function ekranSazetak() {
    if (!nacrt) { idi('#/testovi'); return; }
    var poredak = nacrt.rezultati.slice().sort(function (a, b) { return b.ukupnoDeonica - a.ukupnoDeonica; });

    app.innerHTML =
      '<div class="zaglavlje"><h1>Rezultati</h1></div>' +
      '<div class="kartica slab">Ispravi rezultat dugmadima <b>−</b> i <b>+</b> ako je oznaka data sekundu prerano ili prekasno.</div>' +
      '<div class="kartica">' +
      '<label for="snaziv">Naziv</label><input id="snaziv" value="' + esc(nacrt.naziv) + '">' +
      '<label for="sbeleska">Beleška</label><textarea id="sbeleska">' + esc(nacrt.beleska) + '</textarea>' +
      '</div>' +
      poredak.map(function (r, i) {
        return '<div class="kartica" data-id="' + esc(r.igracId) + '">' +
          '<div class="red"><div class="rast"><b>' + (i + 1) + '. ' + esc(r.ime) + '</b>' +
          (r.broj ? ' <span class="slab">#' + esc(r.broj) + '</span>' : '') +
          '<div class="slab" data-polje="mere">' + r.metara + ' m · ' + fmtVreme(r.vremeS) +
          (r.vo2max != null ? ' · VO2max ' + r.vo2max : '') + '</div></div>' +
          '<button class="malo" data-akcija="minus">−</button>' +
          '<div class="krupno" style="min-width:64px;text-align:center">' + P.fmtLevel(r.nivo, r.deonica) + '</div>' +
          '<button class="malo" data-akcija="plus">+</button></div>' +
          '<div class="red" style="margin-top:8px;gap:8px">' +
          '<select data-akcija="status" class="rast">' +
          ['ispao', 'odustao', 'povreda', 'zavrsio'].map(function (s) {
            return '<option value="' + s + '"' + (s === r.status ? ' selected' : '') + '>' + statusTekst(s) + '</option>';
          }).join('') + '</select>' +
          '<input class="rast" data-akcija="beleska" placeholder="beleška" value="' + esc(r.beleska || '') + '">' +
          '</div></div>';
      }).join('') +
      '<div class="dugmad puno razmak"><button class="glavno" id="sacuvajTest">Sačuvaj test</button></div>' +
      '<div class="dugmad puno">' +
      (run && run.proteklo() < P.TOTAL_TIME ? '<button id="nazadNaTest">‹ Nazad na test</button>' : '') +
      '<button class="tiho" id="odbaciTest">Odbaci rezultate</button></div>';

    var nazadDugme = app.querySelector('#nazadNaTest');
    if (nazadDugme) nazadDugme.addEventListener('click', function () {
      // test se vraca u pauzi; dugmetom ↺ vraca se igrac koji je greskom oznacen
      if (run.status === 'gotovo') run.status = 'pauza';
      nacrt = null;
      idi('#/tok');
    });

    app.querySelector('#sacuvajTest').addEventListener('click', function () {
      nacrt.naziv = vrednost('#snaziv');
      nacrt.beleska = vrednost('#sbeleska');
      global.DB.sacuvajTest(nacrt);
      global.DB.obrisiTok();
      var id = nacrt.id;
      nacrt = null;
      run = null;
      izabrani = {};
      poruka('Test sačuvan.');
      idi('#/test/' + id);
    });
    app.querySelector('#odbaciTest').addEventListener('click', function () {
      if (!global.confirm('Odbaciti rezultate ovog testiranja?')) return;
      global.DB.obrisiTok();
      nacrt = null;
      run = null;
      idi('#/testovi');
    });
  }

  app.addEventListener('click', function (e) {
    if ((global.location.hash || '') !== '#/sazetak') return;
    sazetakKlik(e);
  });

  function sazetakKlik(e) {
    var dugme = e.target.closest('button[data-akcija]');
    if (!dugme || !nacrt) return;
    var kart = dugme.closest('.kartica[data-id]');
    if (!kart) return;
    var id = kart.getAttribute('data-id');
    var r = null;
    nacrt.rezultati.forEach(function (x) { if (x.igracId === id) r = x; });
    if (!r) return;
    var pomak = dugme.getAttribute('data-akcija') === 'plus' ? 1 : -1;
    postaviRezultat(r, Math.max(0, Math.min(P.TOTAL_SHUTTLES, r.ukupnoDeonica + pomak)));
    var ls = P.toLevelShuttle(r.ukupnoDeonica);
    kart.querySelector('.krupno').textContent = P.fmtLevel(ls.level, ls.shuttle);
    kart.querySelector('[data-polje="mere"]').textContent = r.metara + ' m · ' + fmtVreme(r.vremeS) +
      (r.vo2max != null ? ' · VO2max ' + r.vo2max : '');
  }

  function postaviRezultat(r, zavrseno) {
    var ls = P.toLevelShuttle(zavrseno);
    r.nivo = ls.level;
    r.deonica = ls.shuttle;
    r.ukupnoDeonica = zavrseno;
    r.metara = zavrseno * P.DISTANCE_M;
    r.vremeS = P.timeAt(ls.level, ls.shuttle);
    r.vo2max = P.vo2max(ls.level, ls.shuttle);
    r.vo2maxLeger = P.vo2maxLeger(ls.level, ls.shuttle, r.godine);
  }

  /* promene u poljima sazetka (status, beleska) */
  app.addEventListener('change', function (e) {
    if (!nacrt || (global.location.hash || '') !== '#/sazetak') return;
    var polje = e.target.closest('[data-akcija]');
    if (!polje) return;
    var kart = polje.closest('.kartica[data-id]');
    if (!kart) return;
    var id = kart.getAttribute('data-id');
    nacrt.rezultati.forEach(function (r) {
      if (r.igracId !== id) return;
      if (polje.getAttribute('data-akcija') === 'status') r.status = polje.value;
      if (polje.getAttribute('data-akcija') === 'beleska') r.beleska = polje.value;
    });
  });

  /* ---------- istorija testova ---------- */

  function ekranTestovi() {
    var lista = global.DB.testovi();
    app.innerHTML =
      '<div class="zaglavlje"><h1>Testovi</h1><a class="dugme glavno" href="#/novi">+ Novi</a></div>' +
      opomenaZaKopiju() +
      (lista.length ? lista.map(function (t) {
        var v = global.Testovi.vrsta(t.vrsta);
        var rez = t.rezultati || [];
        var najbolji = v.poredi ? rez.reduce(function (a, r) {
          return global.Testovi.bolji(v, v.glavna(r), a ? v.glavna(a) : null) ? r : a;
        }, null) : null;
        return '<a class="kartica klik red g-' + v.kljucGrupe + '" href="#/test/' + esc(t.id) + '" style="color:inherit;text-decoration:none">' +
          '<div class="rast"><div class="skraceno"><b>' + esc(t.naziv || v.naziv) + '</b></div>' +
          '<div class="slab skraceno">' + esc(v.kratko) + ' · ' + fmtDatum(t.datum) + ' · ' + rez.length + ' učesnika' +
          (t.lokacija ? ' · ' + esc(t.lokacija) : '') + '</div></div>' +
          '<div class="sredina ishod">' +
          (najbolji ? '<div class="krupno">' + esc(v.prikaz(najbolji)) + '</div><div class="slab">najbolji</div>'
            : '<div class="krupno">' + rez.length + '</div><div class="slab">' +
              mnozina(rez.length, 'merenje', 'merenja', 'merenja') + '</div>') +
          '</div></a>';
      }).join('') : '<div class="prazno">Još nema odrađenih testiranja.</div>');
  }

  /* Evidencija stoji samo u ovom pregledacu: brisanje podataka pregledaca
     je brise. Zato se javlja cim ima testiranja koja nisu ni u jednoj kopiji. */
  function opomenaZaKopiju() {
    var datum = global.DB.nijeUKopiji();
    var s = global.Server.stanje();
    if (s.istekla) return opomenaZaPrijavu();
    if (!datum || (s.prijavljen && !s.ceka)) return '';
    var kopija = global.DB.podesavanja().poslednjaKopija;
    return '<div class="kartica opomena-kopija">' +
      '<b>Evidencija nije nigde kopirana</b>' +
      '<div class="slab">' +
      (kopija ? 'Poslednja kopija je od ' + fmtDatum(kopija) + ', a ima novijih testiranja.'
        : 'Podaci stoje samo u ovom pregledaču. Ako se obrišu podaci pregledača, nema ih više.') +
      '</div>' +
      '<div class="dugmad razmak"><a class="dugme" href="#/podesavanja">Napravi kopiju</a></div></div>';
  }

  function opomenaZaPrijavu() {
    if (!global.Server.stanje().istekla) return '';
    return '<div class="kartica opomena-kopija">' +
      '<b>Prijava je istekla</b>' +
      '<div class="slab">Sve što upišeš ostaje na telefonu, ali ne stiže do ostalih trenera dok se ponovo ne prijaviš.</div>' +
      '<div class="dugmad razmak"><a class="dugme" href="#/podesavanja">Prijavi se</a></div></div>';
  }

  function ekranTest(id) {
    var t = global.DB.test(id);
    if (!t) { idi('#/testovi'); return; }
    var v = global.Testovi.vrsta(t.vrsta);
    var rez = poredak(t.rezultati || [], v);

    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button><h1 class="skraceno">' +
      esc(t.naziv || v.naziv) + '</h1></div>' +
      '<div class="kartica slab">' +
      [esc(v.naziv), fmtDatumVreme(t.datum), t.lokacija ? esc(t.lokacija) : '', rez.length + ' učesnika',
        v.nacini.length > 1 ? esc(global.Testovi.nacin(t.merenje || v.nacini[0]).naziv) : '']
        .filter(Boolean).join(' · ') +
      (t.beleska ? '<div style="margin-top:6px">' + esc(t.beleska) + '</div>' : '') + '</div>' +
      '<div class="kartica"><div class="uvijeno"><table class="tabela">' +
      '<tr><th>#</th><th>Igrač</th>' +
      v.kolonePrikaz.map(function (k) { return '<th class="broj">' + esc(k) + '</th>'; }).join('') +
      '</tr>' +
      rez.map(function (r, i) {
        return '<tr><td>' + (i + 1) + '</td>' +
          '<td class="skraceno"><a href="#/igrac/' + esc(r.igracId) + '">' + esc(r.ime) + '</a>' +
          '<div class="slab">' + [esc(r.grupa), statusTekst(r.status)].filter(Boolean).join(' · ') + '</div></td>' +
          v.redPrikaz(r).map(function (c) {
            return '<td class="broj">' + (c.jako ? '<b>' + esc(c.tekst) + '</b>' : esc(c.tekst)) + '</td>';
          }).join('') +
          '</tr>';
      }).join('') +
      '</table></div></div>' +
      '<div class="dugmad razmak">' +
      '<a class="dugme glavno" href="#/izvestaj/' + esc(t.id) + '">Izveštaj</a>' +
      '<button id="csv">Izvezi CSV</button></div>' +
      '<div class="dugmad razmak"><button class="opasno" id="obrisi">Obriši test</button></div>';

    app.querySelector('#nazad').addEventListener('click', function () { idi('#/testovi'); });
    app.querySelector('#csv').addEventListener('click', function () {
      var ime = v.id + '-' + (t.datum || '').slice(0, 10) + '.csv';
      if (preuzmi(ime, '\ufeff' + global.DB.csvTesta(t), 'text/csv')) poruka('CSV preuzet.');
    });
    app.querySelector('#obrisi').addEventListener('click', function () {
      if (!global.confirm('Obrisati ovo testiranje i sve njegove rezultate?')) return;
      global.DB.obrisiTest(t.id);
      poruka('Test obrisan.');
      idi('#/testovi');
    });
  }

  /* Poredak po rezultatu - smer zavisi od toga sta je kod tog testa bolje. */
  function poredak(rezultati, v) {
    return rezultati.slice().sort(function (a, b) {
      var x = v.glavna(a), y = v.glavna(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return v.boljeJe === 'manje' ? x - y : y - x;
    });
  }

  /* ---------- izbor testa i unos rezultata ---------- */

  var unosGrupa = null;      // filter grupe na ekranu unosa

  function ekranIzborTesta() {
    var tok = global.DB.ucitajTok();
    var skorasnje = global.DB.vrsteUIstoriji();

    app.innerHTML =
      '<div class="zaglavlje"><h1>Novi test</h1></div>' +
      (tok && tok.status !== 'gotovo' ?
        '<div class="kartica"><b>Započet beep test koji nije završen</b>' +
        '<div class="slab">' + esc(tok.naziv || 'bez naziva') + ' · ' + fmtDatumVreme(tok.datum) +
        ' · ' + (tok.ucesnici || []).length + ' učesnika</div>' +
        '<div class="dugmad puno razmak"><button class="glavno" id="nastaviTok">Nastavi</button>' +
        '<button id="odbaciTok">Odbaci</button></div></div>' : '') +
      global.Testovi.poGrupama().map(function (g) {
        return '<div class="kartica testovi"><h2>' + esc(g.grupa) + '</h2>' +
          g.vrste.map(function (v) {
            var skoro = skorasnje.indexOf(v.id) >= 0 ? '<span class="slab"> · rađeno</span>' : '';
            return '<a class="stavka klik g-' + v.kljucGrupe + '" href="' + (v.unos === 'protokol' ? '#/novi/' + v.id : '#/unos/' + v.id) + '"' +
              ' style="color:inherit;text-decoration:none">' +
              '<span class="tacka"></span>' +
              '<div class="rast"><b>' + esc(v.naziv) + '</b>' + skoro +
              '<div class="slab">' + esc(v.opis) + '</div></div><span class="slab">›</span></a>';
          }).join('') + '</div>';
      }).join('');

    var nastavi = app.querySelector('#nastaviTok');
    if (nastavi) {
      nastavi.addEventListener('click', function () {
        global.Zvuk.otkljucaj();
        run = global.Run.izToka(tok, { onPromena: osveziTok, onKraj: krajTesta });
        idi('#/tok');
      });
      app.querySelector('#odbaciTok').addEventListener('click', function () {
        if (!global.confirm('Odbaciti započeto testiranje?')) return;
        global.DB.obrisiTok();
        ekranIzborTesta();
      });
    }
  }

  /* Unos rezultata za testove bez svog protokola: pokusaji ili merenja. */
  function ekranUnos(vrstaId) {
    var v = global.Testovi.vrsta(vrstaId);
    if (v.unos === 'protokol') { idi('#/novi/' + v.id); return; }
    var grupe = global.DB.grupe();
    var svi = global.DB.igraci(false);
    var lista = svi.filter(function (p) { return !unosGrupa || p.grupa === unosGrupa; });

    app.innerHTML =
      '<div class="zaglavlje"><button class="tiho" id="nazad">‹ Nazad</button><h1 class="skraceno">' + esc(v.naziv) + '</h1></div>' +
      '<div class="kartica slab">' + esc(v.opis) + ' · ' +
      (v.unos === 'pokusaji' ? v.pokusaja + ' pokušaja, računa se ' +
        (v.boljeJe === 'manje' ? 'najkraće vreme' : 'najbolji') : 'merenje') + '</div>' +
      '<div class="kartica">' +
      '<label for="unaziv">Naziv</label><input id="unaziv" value="' + esc(v.naziv + ' ' + fmtDatum(new Date().toISOString())) + '">' +
      '<label for="udatum">Datum</label><input id="udatum" type="date" value="' + danas() + '">' +
      '<label for="umesto">Mesto</label><input id="umesto" placeholder="npr. sala, teren">' +
      '<label for="ubeleska">Beleška</label><textarea id="ubeleska" placeholder="uslovi, oprema, sastav ekipe…"></textarea>' +
      (v.nacini.length > 1 ? '<label for="unacin">Čime je mereno</label><select id="unacin">' +
        v.nacini.map(function (n) {
          var x = global.Testovi.nacin(n);
          return '<option value="' + esc(x.id) + '">' + esc(x.naziv) + ' — ' + esc(x.opis) + '</option>';
        }).join('') + '</select>' : '') +
      '</div>' +
      (grupe.length ? '<div class="kartica"><label for="ugrupa">Grupa</label><select id="ugrupa">' +
        '<option value="">— sve grupe —</option>' +
        grupe.map(function (g) {
          return '<option value="' + esc(g) + '"' + (g === unosGrupa ? ' selected' : '') + '>' + esc(g) + '</option>';
        }).join('') + '</select></div>' : '') +
      (lista.length ? lista.map(function (p) { return redUnosa(p, v); }).join('')
        : '<div class="prazno">Nema igrača. Prvo ih dodaj u delu <b>Igrači</b>.</div>') +
      '<div class="kartica slab">Igrači kojima ništa nije upisano se ne čuvaju.</div>' +
      '<div class="dugmad puno razmak"><button class="glavno" id="usacuvaj">Sačuvaj rezultate</button></div>';

    app.querySelector('#nazad').addEventListener('click', function () { idi('#/novi'); });
    var pg = app.querySelector('#ugrupa');
    if (pg) pg.addEventListener('change', function (e) { unosGrupa = e.target.value; ekranUnos(vrstaId); });

    app.querySelector('#usacuvaj').addEventListener('click', function () { sacuvajUnos(v); });
  }

  /* Posle svakog upisa se odmah vidi koji je rezultat najbolji. Osluskivac
     stoji jednom, na nivou modula - inace bi se gomilao pri svakom crtanju. */
  app.addEventListener('input', function (e) {
    var m = (global.location.hash || '').match(/^#\/unos\/([^/]+)$/);
    if (!m) return;
    var polje = e.target.closest('input[data-pokusaj], input[data-osnovica]');
    if (!polje) return;
    var kart = polje.closest('.kartica[data-id]');
    if (!kart) return;
    var v = global.Testovi.vrsta(m[1]);
    var vrednosti = Array.prototype.map.call(kart.querySelectorAll('input[data-pokusaj]'), function (x) {
      return uBroj(x.value);
    });
    var osnovica = kart.querySelector('input[data-osnovica]');
    var zapis = { pokusaji: vrednosti };
    if (osnovica) zapis.osnovica = uBroj(osnovica.value);
    var polje2 = kart.querySelector('[data-polje="najbolji"]');
    if (polje2) polje2.textContent = v.prikaz(zapis);
  });

  function redUnosa(p, v) {
    var polja = v.unos === 'pokusaji'
      ? (v.osnovica ? [osnovicaPolje(p, v)] : []).concat(Array.apply(null, Array(v.pokusaja)).map(function (x, i) {
          return '<div class="rast"><label class="slab" for="' + esc(p.id) + '-' + i + '">' + (i + 1) + '. ' + esc(v.nazivPokusaja) + '</label>' +
            '<div class="red" style="gap:4px">' +
            '<input class="rast" id="' + esc(p.id) + '-' + i + '" data-pokusaj="' + i + '" inputmode="decimal" placeholder="' + esc(v.jedinica) + '">' +
            (v.stoperica ? '<button class="malo" type="button" data-stoperica="' + i + '" title="štoperica">⏱</button>' : '') +
            '</div></div>';
        }))
      : v.polja.map(function (f) {
          /* zatecena vrednost se ponudi, pa se menja samo ono sto je izmereno */
          var sad = zatecenaMera(p, v, f);
          return '<div class="rast"><label class="slab" for="' + esc(p.id) + '-' + esc(f.kljuc) + '">' + esc(f.naziv) + '</label>' +
            '<input id="' + esc(p.id) + '-' + esc(f.kljuc) + '" data-mera="' + esc(f.kljuc) + '" inputmode="decimal"' +
            ' value="' + esc(sad) + '" placeholder="' + esc(f.jedinica) + '"></div>';
        });

    return '<div class="kartica unos" data-id="' + esc(p.id) + '">' +
      '<div class="red"><div class="rast skraceno"><b>' + esc(p.ime) + '</b>' +
      (p.broj ? ' <span class="slab">#' + esc(p.broj) + '</span>' : '') + '</div>' +
      (v.unos === 'pokusaji' ? '<div class="krupno" data-polje="najbolji" style="min-width:74px;text-align:right">—</div>' : '') +
      '</div>' +
      '<div class="red" style="gap:8px;margin-top:6px">' + polja.join('') + '</div>' +
      '</div>';
  }

  app.addEventListener('click', function (e) {
    var m = (global.location.hash || '').match(/^#\/unos\/([^/]+)$/);
    if (!m) return;
    var dugme = e.target.closest('button[data-stoperica]');
    if (!dugme) return;
    var kart = dugme.closest('.kartica[data-id]');
    if (!kart) return;
    var igrac = global.DB.igrac(kart.getAttribute('data-id'));
    var i = parseInt(dugme.getAttribute('data-stoperica'), 10);
    var polje = kart.querySelectorAll('input[data-pokusaj]')[i];
    stoperica(global.Testovi.vrsta(m[1]), igrac, i, polje);
  });

  /* Stoperica preko celog ekrana: na terenu se pogadja i bez gledanja.
     Merenje rukom nosi oko 0,2 s greske - zato tako i pise na ekranu. */
  function stoperica(v, igrac, redni, polje) {
    var pocetak = null, stalo = null, sat = null;
    var omot = document.createElement('div');
    omot.className = 'odbrojavanje stoperica';
    document.body.appendChild(omot);
    crtaj();

    function proteklo() {
      if (pocetak == null) return 0;
      return ((stalo == null ? global.performance.now() : stalo) - pocetak) / 1000;
    }

    function crtaj() {
      var t = proteklo();
      omot.innerHTML =
        '<div class="kartica" style="min-width:280px;max-width:92vw;text-align:center">' +
        '<div class="slab">' + esc(igrac ? igrac.ime : '') + ' · ' + (redni + 1) + '. pokušaj</div>' +
        '<div class="broj" id="sVreme">' + global.Testovi.broj(t, 2) + '</div>' +
        '<div class="slab">sekundi</div>' +
        (pocetak == null
          ? '<div class="dugmad puno razmak"><button class="glavno" id="sKreni">Kreni</button></div>' +
            '<div class="slab">Merenje rukom greši oko 0,2 s — za pravo testiranje bolje foto-ćelije.</div>'
          : (stalo == null
            ? '<div class="dugmad puno razmak"><button class="opasno" id="sStani">Stani</button></div>'
            : '<div class="dugmad puno razmak"><button class="glavno" id="sUpisi">Upiši</button>' +
              '<button id="sPonovi">Ponovo</button></div>')) +
        '<div class="dugmad puno"><button class="tiho" id="sOdustani">Odustani</button></div>' +
        '</div>';
      vezi();
    }

    function vezi() {
      var kreni = omot.querySelector('#sKreni');
      if (kreni) kreni.addEventListener('click', function () {
        pocetak = global.performance.now();
        stalo = null;
        crtaj();
        sat = global.setInterval(function () {
          var polje2 = omot.querySelector('#sVreme');
          if (polje2) polje2.textContent = global.Testovi.broj(proteklo(), 2);
        }, 31);
      });
      var stani = omot.querySelector('#sStani');
      if (stani) stani.addEventListener('click', function () {
        stalo = global.performance.now();
        zaustavi();
        crtaj();
      });
      var upisi = omot.querySelector('#sUpisi');
      if (upisi) upisi.addEventListener('click', function () {
        polje.value = global.Testovi.broj(proteklo(), 2);
        polje.dispatchEvent(new Event('input', { bubbles: true }));
        zatvori();
      });
      var ponovi = omot.querySelector('#sPonovi');
      if (ponovi) ponovi.addEventListener('click', function () {
        pocetak = null; stalo = null;
        crtaj();
      });
      omot.querySelector('#sOdustani').addEventListener('click', zatvori);
    }

    function zaustavi() { if (sat) { global.clearInterval(sat); sat = null; } }
    function zatvori() { zaustavi(); omot.remove(); }
  }

  /* Sta je kod ovog igraca poslednje izmereno - iz kartona ili iz merenja. */
  function zatecenaMera(p, v, f) {
    var uKartonu = v.uIgraca && v.uIgraca[f.kljuc] ? p[v.uIgraca[f.kljuc]] : null;
    if (uKartonu != null && uKartonu !== '') return uKartonu;
    var zadnje = global.DB.poslednjeMerenje(p.id);
    var vrednost = zadnje && zadnje.vrednosti ? zadnje.vrednosti[f.kljuc] : null;
    return vrednost == null ? '' : vrednost;
  }

  /* Dohvat u stojecem stavu: ponudi se iz poslednjeg merenja tela, pa trener
     ne mora da ga meri ponovo - ali sme da ga ispravi na licu mesta. */
  function osnovicaPolje(p, v) {
    var zadnje = global.DB.poslednjeMerenje(p.id);
    var dohvat = zadnje && zadnje.vrednosti ? zadnje.vrednosti.dohvat : null;
    return '<div class="rast osnovica"><label class="slab" for="' + esc(p.id) + '-osnovica">dohvat u stojećem stavu</label>' +
      '<input id="' + esc(p.id) + '-osnovica" data-osnovica="1" inputmode="decimal"' +
      ' value="' + esc(dohvat == null ? '' : dohvat) + '" placeholder="cm"></div>';
  }

  /* Broj iz polja: prihvata i zarez, jer tako pise na nasoj tastaturi. */
  function uBroj(tekst) {
    var t = String(tekst == null ? '' : tekst).trim().replace(',', '.');
    if (t === '') return null;
    var x = Number(t);
    return isNaN(x) ? null : x;
  }

  function sacuvajUnos(v) {
    var rezultati = [];
    Array.prototype.forEach.call(app.querySelectorAll('.kartica[data-id]'), function (kart) {
      var id = kart.getAttribute('data-id');
      var p = global.DB.igrac(id);
      if (!p) return;
      var r = {
        igracId: p.id,
        ime: p.ime,
        broj: p.broj || '',
        grupa: p.grupa || '',
        godine: global.DB.godine(p, app.querySelector('#udatum').value),
        status: 'zavrsio',
        beleska: ''
      };
      if (v.unos === 'pokusaji') {
        r.pokusaji = Array.prototype.map.call(kart.querySelectorAll('input[data-pokusaj]'), function (x) {
          return uBroj(x.value);
        });
        if (!r.pokusaji.some(function (x) { return x != null; })) return;
        var polje = kart.querySelector('input[data-osnovica]');
        /* dohvat se pamti uz rezultat: novo merenje tela ne sme naknadno da
           promeni stare skokove */
        if (polje) r.osnovica = uBroj(polje.value);
        v.izracunaj(r);
      } else {
        r.vrednosti = {};
        var imaNesto = false;
        Array.prototype.forEach.call(kart.querySelectorAll('input[data-mera]'), function (x) {
          var broj = uBroj(x.value);
          if (broj == null) return;
          r.vrednosti[x.getAttribute('data-mera')] = broj;
          imaNesto = true;
        });
        if (!imaNesto) return;
      }
      rezultati.push(r);
    });

    if (!rezultati.length) {
      poruka('Nije upisan nijedan rezultat.');
      return;
    }

    var datum = app.querySelector('#udatum').value || danas();
    var t = global.DB.sacuvajTest({
      vrsta: v.id,
      naziv: vrednost('#unaziv') || v.naziv,
      merenje: vrednost('#unacin') || v.nacini[0],
      datum: new Date(datum + 'T' + new Date().toTimeString().slice(0, 8)).toISOString(),
      lokacija: vrednost('#umesto'),
      beleska: vrednost('#ubeleska'),
      rezultati: rezultati
    });
    poruka(rezultati.length + ' rezultat(a) sačuvano.');
    idi('#/test/' + t.id);
  }

  /* ---------- izvestaj o testiranju ---------- */

  /* Ono sto se pokazuje klubu i roditelju: ko je gde, koliko je prosek i
     ko je napredovao u odnosu na prosli put. Stampa se sa telefona. */
  function ekranIzvestaj(id) {
    var p = global.Uporedi.zaTestiranje(id);
    if (!p) { idi('#/testovi'); return; }
    var v = p.vrsta, t = p.test;

    app.innerHTML =
      '<div class="zaglavlje bez-stampe"><button class="tiho" id="nazad">‹ Nazad</button>' +
      '<h1 class="rast skraceno">Izveštaj</h1>' +
      '<button class="malo" id="stampaj">Štampaj</button></div>' +
      '<div class="izvestaj">' +
      '<div class="kartica g-' + v.kljucGrupe + '">' +
      '<h2>' + esc(t.naziv || v.naziv) + '</h2>' +
      '<div class="slab">' + [esc(v.naziv), fmtDatum(t.datum), t.lokacija ? esc(t.lokacija) : '',
        v.nacini.length > 1 ? 'mereno: ' + esc(global.Testovi.nacin(t.merenje || v.nacini[0]).naziv) : '']
        .filter(Boolean).join(' · ') + '</div>' +
      (t.beleska ? '<div class="razmak">' + esc(t.beleska) + '</div>' : '') +
      '</div>' +

      '<div class="kartica"><div class="red sredina">' +
      '<div class="rast"><div class="krupno">' + p.ucesnika + '</div><div class="natpis">učesnika</div></div>' +
      (p.prosek != null ? '<div class="rast"><div class="krupno">' +
        esc(v.osa ? v.osa(p.prosek) : global.Testovi.broj(p.prosek, v.decimala || 0)) +
        '</div><div class="natpis">prosek</div></div>' : '') +
      (p.redovi.length ? '<div class="rast"><div class="krupno">' + esc(v.prikaz(p.redovi[0].rezultat)) +
        '</div><div class="natpis">najbolji</div></div>' : '') +
      '</div>' +
      (p.napredovalo + p.nazadovalo > 0
        ? '<div class="sredina slab razmak">u odnosu na prethodno testiranje: <b>' + p.napredovalo +
          '</b> napredovalo, <b>' + p.nazadovalo + '</b> slabije</div>' : '') +
      '</div>' +

      '<div class="kartica"><h2>Poredak</h2><table class="tabela">' +
      '<tr><th>#</th><th>Igrač</th><th class="broj">Rezultat</th><th class="broj">Pomak</th></tr>' +
      p.redovi.map(function (red) {
        var r = red.rezultat;
        var pomak = red.pomak;
        var tekstPomaka = '—';
        if (pomak) {
          var znak = pomak.razlika > 0 ? '+' : (pomak.razlika < 0 ? '−' : '');
          tekstPomaka = znak + global.Testovi.broj(Math.abs(pomak.razlika), v.decimala || 0);
        }
        return '<tr><td>' + red.mesto + '</td>' +
          '<td>' + esc(r.ime) + (r.broj ? ' <span class="slab">#' + esc(r.broj) + '</span>' : '') +
          (r.grupa ? '<div class="slab">' + esc(r.grupa) +
            (r.status && r.status !== 'zavrsio' ? ' · ' + esc(statusTekst(r.status)) : '') + '</div>' : '') + '</td>' +
          '<td class="broj"><b>' + esc(v.prikaz(r)) + '</b></td>' +
          '<td class="broj ' + (pomak ? (pomak.bolje ? 'bolje' : (pomak.razlika ? 'slabije' : '')) : '') + '">' +
          esc(tekstPomaka) + '</td></tr>';
      }).join('') +
      '</table>' +
      '<div class="slab razmak">Pomak je razlika u odnosu na prethodno testiranje istog testa' +
      (v.jedinica ? ', u jedinici „' + esc(v.jedinica) + '“' : '') + '. ' +
      (v.boljeJe === 'manje' ? 'Kod ovog testa je manji broj bolji.' : '') + '</div>' +
      '</div>' +

      '<div class="slab sredina razmak">Poređenje je u odnosu na evidenciju ovog kluba, ' +
      'ne u odnosu na norme za uzrast.</div>' +
      '</div>';

    app.querySelector('#nazad').addEventListener('click', function () { idi('#/test/' + t.id); });
    app.querySelector('#stampaj').addEventListener('click', function () { global.print(); });
  }

  /* ---------- podesavanja ---------- */

  function ekranPodesavanja() {
    /* koju verziju telefon zaista ima - da se ne nagadja kad nesto zapne */
    var oVerziji = VERZIJA;
    var pod = global.DB.podesavanja();
    var igraca = global.DB.igraci(true).length, testiranja = global.DB.testovi().length;
    app.innerHTML =
      '<div class="zaglavlje"><h1>Podešavanja</h1></div>' +
      '<div class="kartica" id="klub"></div>' +
      '<div class="kartica">' +
      prekidac('opomena', 'Opomena pre ispadanja', pod.opomena) +
      prekidac('zvuk', 'Zvučni signal', pod.zvuk) +
      prekidac('najava', 'Govorna najava nivoa', pod.najava) +
      prekidac('ekranBudan', 'Drži ekran uključen tokom testa', pod.ekranBudan) +
      '<label for="odbroj">Odbrojavanje pre starta</label>' +
      '<select id="odbroj">' + [0, 3, 5, 10].map(function (n) {
        return '<option value="' + n + '"' + (n === pod.odbrojavanje ? ' selected' : '') + '>' + (n === 0 ? 'bez odbrojavanja' : n + ' s') + '</option>';
      }).join('') + '</select>' +
      '<div class="dugmad razmak"><button class="malo" id="proba">Proba zvuka</button></div>' +
      '</div>' +
      '<div class="kartica"><h2>Podaci</h2>' +
      '<div class="slab">' + brojem(igraca, testiranja, ' · ') + '. ' +
      (global.Server.stanje().prijavljen ? 'Evidencija je i na serveru kluba; kopija je dodatna sigurnost.'
        : 'Sve stoji u ovom pregledaču — napravi rezervnu kopiju pre brisanja podataka pregledača ili promene telefona.') + '</div>' +
      '<div class="dugmad razmak"><button id="izvoz">Izvoz (JSON)</button>' +
      '<button id="csv">Svi rezultati (CSV)</button></div>' +
      '<div class="slab">Poslednja kopija: ' +
      (pod.poslednjaKopija ? fmtDatumVreme(pod.poslednjaKopija) : '<b>nikad</b>') + '</div>' +
      '<div class="dugmad razmak"><button id="uvoz">Uvoz iz datoteke</button></div>' +
      '<input type="file" id="datoteka" accept="application/json,.json" style="display:none">' +
      '<div class="dugmad razmak"><button class="opasno" id="brisi">Obriši sve podatke</button></div>' +
      '</div>' +
      '<div class="kartica"><h2>Verzija</h2>' +
      '<div class="red"><div class="rast slab">Aplikacija na ovom uređaju</div>' +
      '<b id="overzija">' + esc(oVerziji) + '</b></div>' +
      '<div class="slab" style="margin-top:6px">Nova verzija se povlači sama kad ima mreže. ' +
      'Ako ostane stara, pritisni <b>Proveri ažuriranje</b>.</div>' +
      '<div class="dugmad razmak"><button id="azuriraj">Proveri ažuriranje</button></div>' +
      '</div>' +
      '<div class="kartica"><h2>Kako se radi test</h2>' +
      '<p class="slab">Dve linije na ' + P.DISTANCE_M + ' m. Trči se od signala do signala; ko dva puta uzastopno ne stigne na liniju, ispada. ' +
      'Test ima ' + P.LEVELS.length + ' nivoa i ' + P.TOTAL_SHUTTLES + ' deonica, ukupno ' + fmtVreme(P.TOTAL_TIME) + ' trčanja.</p>' +
      '<p class="slab">Dodir na pločicu igrača označava promašaj, drugi dodir ispadanje. Dugi pritisak nudi <b>odustao</b> i <b>povreda</b>. ' +
      'Dugme ↺ vraća igrača u trku ako je dodir bio greška.</p>' +
      '<p class="slab">VO2max se računa po Ramsbottomu (ne traži godine); kad je upisan datum rođenja, uz rezultat stoji i Légerova procena.</p>' +
      '</div>';

    nacrtajKlub();

    app.querySelectorAll('input[type="checkbox"][data-k]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        global.DB.postavi(cb.getAttribute('data-k'), cb.checked);
        if (cb.getAttribute('data-k') === 'zvuk') global.Zvuk.utisaj(!cb.checked);
      });
    });
    app.querySelector('#odbroj').addEventListener('change', function (e) {
      global.DB.postavi('odbrojavanje', parseInt(e.target.value, 10));
    });
    app.querySelector('#proba').addEventListener('click', function () { global.Zvuk.proba(); });

    app.querySelector('#izvoz').addEventListener('click', function () {
      if (!preuzmi('beep-test-' + danas() + '.json', global.DB.izvoz(), 'application/json')) return;
      global.DB.zapamtiKopiju();
      poruka('Kopija preuzeta.');
      ekranPodesavanja();
    });
    app.querySelector('#csv').addEventListener('click', function () {
      if (preuzmi('beep-test-svi-rezultati-' + danas() + '.csv', '﻿' + global.DB.csv(), 'text/csv')) poruka('CSV preuzet.');
    });
    app.querySelector('#uvoz').addEventListener('click', function () { app.querySelector('#datoteka').click(); });
    app.querySelector('#datoteka').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var citac = new FileReader();
      citac.onload = function () {
        var nalaz = dekodiraj(citac.result);
        if (nalaz.kodna !== 'utf-8') {
          poruka('Datoteka nije UTF-8; pročitana je kao ' + nalaz.kodna + '.');
        }
        pitaj('Uvoz podataka', [
          { tekst: 'Dodaj uz postojeće', vrednost: 'spoji', klasa: 'glavno' },
          { tekst: 'Zameni sve', vrednost: 'zameni', klasa: 'opasno' }
        ]).then(function (izbor) {
          if (!izbor) return;
          try {
            global.DB.uvoz(nalaz.tekst, izbor === 'spoji');
            /* kopija ume da bude stara, pa se sa klubom poredi od pocetka */
            global.Server.zaboraviRazmenu();
            uskladiUskoro(500);
            poruka('Uvezeno.');
            ekranPodesavanja();
          } catch (err) {
            global.alert('Uvoz nije uspeo: ' + err.message);
          }
        });
      };
      if (global.TextDecoder) {
        citac.onerror = function () { global.alert('Datoteka nije pročitana.'); };
        citac.readAsArrayBuffer(f);
      } else {
        citac.readAsText(f);
      }
    });
    app.querySelector('#azuriraj').addEventListener('click', function () {
      if (!navigator.serviceWorker) { poruka('Ovaj pregledač ne pamti aplikaciju offline.'); return; }
      poruka('Tražim novu verziju…');
      navigator.serviceWorker.getRegistration().then(function (reg) {
        if (!reg) { poruka('Aplikacija nije zapamćena offline.'); return; }
        return reg.update().then(function () {
          /* ako je nova stigla, preuzima je i stranica se sama osvezava */
          poruka(reg.waiting || reg.installing ? 'Nova verzija se preuzima…' : 'Ovo je najnovija verzija.');
        });
      }).catch(function () { poruka('Provera nije uspela — proveri mrežu.'); });
    });
    app.querySelector('#brisi').addEventListener('click', function () {
      var s = global.Server.stanje();
      if (!global.confirm(s.prijavljen
        ? 'Sve se briše SA OVOG TELEFONA i telefon se odjavljuje. U evidenciji kluba sve ostaje. Nastaviti?'
        : 'Brišu se SVI igrači i sva testiranja iz ovog pregledača. Nastaviti?')) return;
      if ((!s.prijavljen || s.ceka || s.samoOvde) && !global.confirm(s.prijavljen
        ? 'Na telefonu ima izmena koje nisu stigle u klub i izgubiće se. Svejedno obrisati?'
        : 'Sigurno? Ovo se ne može vratiti bez rezervne kopije.')) return;
      global.Server.odjavi();
      isprazniTelefon({});
      poruka('Sve obrisano.');
      ekranPodesavanja();
    });
  }

  /* ---------- evidencija kluba ---------- */

  function isprazniTelefon(podesavanja) {
    global.DB.uvoz(JSON.stringify({ igraci: [], testovi: [], podesavanja: podesavanja }), false);
    global.DB.obrisiTok();
    global.Server.zaboraviRazmenu();
  }

  function brojem(igraca, testiranja, izmedju) {
    return igraca + ' ' + mnozina(igraca, 'igrač', 'igrača', 'igrača') + izmedju +
      testiranja + ' ' + mnozina(testiranja, 'testiranje', 'testiranja', 'testiranja');
  }

  /* Samo ova kartica se crta ponovo kad razmena prodje - ostatak podesavanja
     ostaje kako jeste, a ni zapocet unos lozinke se ne brise. */
  function nacrtajKlub() {
    var k = app.querySelector('#klub');
    if (!k) return;
    var s = global.Server.stanje();
    if (!s.prijavljen) {
      if (k.querySelector('form')) return;
      k.innerHTML =
        '<h2>Evidencija kluba</h2>' +
        '<div class="slab">' + (s.istekla ? 'Prijava je istekla. Podaci na telefonu su sačuvani, samo se prijavi ponovo.'
          : 'Kad se prijaviš, svi treneri vide isti spisak i iste rezultate. Aplikacija i dalje radi bez mreže.') + '</div>' +
        '<form id="prijava">' +
        '<label for="mejl">Mejl</label>' +
        '<input id="mejl" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" required>' +
        '<label for="lozinka">Lozinka</label>' +
        '<input id="lozinka" type="password" autocomplete="current-password" required>' +
        '<div class="slab greska" id="pgreska" role="alert"></div>' +
        '<div class="dugmad puno razmak"><button class="glavno" id="pdugme">Prijavi se</button></div>' +
        '</form>';
      k.querySelector('#prijava').addEventListener('submit', function (e) {
        e.preventDefault();
        prijava(k);
      });
      return;
    }
    k.innerHTML =
      '<h2>' + esc(s.klub || 'Evidencija kluba') + '</h2>' +
      '<div class="slab">' + [esc(s.ime || s.mejl), s.uloga ? esc(s.uloga) : ''].filter(Boolean).join(' · ') + '</div>' +
      '<div class="razmak">' + redRazmene(s) + '</div>' +
      (s.samoOvde ? '<div class="slab razmak">' + s.samoOvde + ' ' + mnozina(s.samoOvde, 'igrač je', 'igrača su', 'igrača je') +
        ' samo na ovom telefonu. Novo dete u evidenciju dodaje vlasnik.</div>' : '') +
      '<div class="dugmad razmak"><button id="uskladi"' + (s.radi ? ' disabled' : '') + '>Uskladi sad</button>' +
      '<button class="tiho" id="odjava">Odjavi se</button></div>';
    k.querySelector('#uskladi').addEventListener('click', function () {
      global.Server.uskladi().then(function () { poruka('Usklađeno.'); }, function () { /* pise u kartici */ });
    });
    k.querySelector('#odjava').addEventListener('click', odjava);
  }

  function redRazmene(s) {
    if (s.radi) return 'Usklađujem…';
    /* bez mreze je u sali obicna stvar, ne kvar */
    if (s.nemaMreze) return esc(s.greska);
    if (s.greska) return '<span class="greska" role="alert">' + esc(s.greska) + '</span>';
    if (s.ceka) return s.ceka + ' ' + mnozina(s.ceka, 'izmena čeka', 'izmene čekaju', 'izmena čeka') + ' slanje.';
    return s.poslednja ? 'Usklađeno ' + fmtDatumVreme(s.poslednja) : 'Još nije usklađeno.';
  }

  /* Telefon koji vec ima svoju evidenciju ne salje je bez pitanja. Pita se pre
     prijave: da se pita posle, zatvorena aplikacija bi pri sledecem otvaranju
     bila prijavljena bez odgovora. */
  function prijava(k) {
    var mejl = k.querySelector('#mejl').value, lozinka = k.querySelector('#lozinka').value;
    var dugme = k.querySelector('#pdugme'), gde = k.querySelector('#pgreska');
    var igraca = global.DB.igraci(true).length, testiranja = global.DB.testovi().length;
    var pitanje = (igraca || testiranja) && !global.Server.stanje().klub
      ? pitaj('Na telefonu već ima ' + brojem(igraca, testiranja, ' i '), [
        { tekst: 'Pošalji ih u evidenciju kluba', vrednost: 'posalji', klasa: 'glavno' },
        { tekst: 'Obriši ih i preuzmi klupsku', vrednost: 'obrisi', klasa: 'opasno' }
      ]) : Promise.resolve('posalji');

    pitanje.then(function (izbor) {
      if (!izbor) return;
      if (izbor === 'obrisi' && !global.confirm('Igrači i testiranja sa ovog telefona nestaju zauvek. Obrisati?')) return;
      gde.textContent = '';
      dugme.disabled = true;
      dugme.textContent = 'Prijavljujem…';
      return global.Server.prijavi(mejl, lozinka).then(function () {
        if (izbor === 'obrisi') isprazniTelefon(global.DB.podesavanja());
        nacrtajKlub();
        return global.Server.uskladi().then(function () { poruka('Prijavljen si.'); }, function () { /* pise u kartici */ })
          .then(function () { if (global.location.hash === '#/podesavanja') ekranPodesavanja(); });
      }, function (e) {
        gde.textContent = e.message;
        dugme.disabled = false;
        dugme.textContent = 'Prijavi se';
      });
    });
  }

  function odjava() {
    var s = global.Server.stanje();
    pitaj('Odjava sa ovog telefona', [
      { tekst: 'Odjavi i obriši evidenciju sa telefona', vrednost: 'obrisi', klasa: 'glavno' },
      { tekst: 'Samo odjavi', vrednost: 'ostavi' }
    ]).then(function (izbor) {
      if (!izbor) return;
      if (izbor === 'obrisi' && (s.ceka || s.samoOvde) &&
        !global.confirm('Na telefonu ima izmena koje nisu stigle u klub i izgubiće se. Svejedno obrisati?')) return;
      global.Server.odjavi();
      if (izbor === 'obrisi') isprazniTelefon(global.DB.podesavanja());
      poruka('Odjavljeno.');
      if (global.location.hash === '#/podesavanja') ekranPodesavanja();
    });
  }

  /* Razmena ide sama: posle izmene, kad se vrati mreza, kad se aplikacija
     otvori. Usred testiranja nikad - tad telefon ima jedan posao. */
  var satRazmene = null;

  function uskladiUskoro(ms) {
    global.clearTimeout(satRazmene);
    satRazmene = global.setTimeout(function () {
      if (global.location.hash === '#/tok' || !global.Server.stanje().prijavljen) return;
      global.Server.uskladi().catch(function () { /* pise u Podesavanjima */ });
    }, ms);
  }

  global.DB.slusaj(function () {
    var s = global.Server.stanje();
    if (s.prijavljen && !s.radi && s.ceka) uskladiUskoro(3000);
  });

  global.Server.slusaj(function (primljeno) {
    nacrtajKlub();
    var s = global.Server.stanje();
    if (s.radi) return;
    if (s.prijavljen && s.ceka && !s.greska) uskladiUskoro(3000);   // izmenjeno dok je razmena trajala
    var kucam = /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '');
    if ((primljeno || s.istekla) && !kucam && !document.querySelector('.odbrojavanje') &&
      /^#\/(igraci|papiri|testovi|igrac\/[^/]+|test\/[^/]+|izvestaj\/[^/]+)$/.test(global.location.hash)) crtaj();
  });

  global.addEventListener('online', function () { uskladiUskoro(500); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    var p = Date.parse(global.Server.stanje().poslednja || '') || 0;
    if (Date.now() - p > 60000) uskladiUskoro(500);
  });

  function prekidac(k, tekst, vrednost) {
    return '<label class="red" style="gap:10px;margin:12px 0">' +
      '<input type="checkbox" data-k="' + k + '"' + (vrednost ? ' checked' : '') + '>' +
      '<span style="color:var(--tekst)">' + esc(tekst) + '</span></label>';
  }

  /* ---------- start ---------- */

  global.DB.load();
  global.Zvuk.utisaj(!global.DB.podesavanja().zvuk);
  if (!global.location.hash || global.location.hash === '#/tok' || global.location.hash === '#/sazetak') {
    global.location.hash = '#/igraci';
  }
  crtaj();
  uskladiUskoro(500);
})(window);

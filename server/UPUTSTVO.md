# Zajednička evidencija kluba — postavljanje

Ovo je uputstvo za otvaranje servera na kom više trenera deli istu evidenciju.
Treba ga proći jednom. Aplikacija i dalje radi bez mreže; server je tu da se
ono što je upisano na jednom telefonu pojavi i na drugom.

## Šta se čime rešava

| | gde stoji | šta se dešava bez mreže |
|---|---|---|
| igrači i testiranja | telefon **i** server | radi normalno, pošalje se kad mreža dođe |
| testiranje u toku | samo telefon | nikad ne zavisi od mreže |
| zvuk, odbrojavanje, tema | samo telefon | svaki trener ima svoja |

Podešavanja se namerno **ne** dele: to je stvar uređaja, ne kluba.

## 1. Nalog i projekat

1. Otvori nalog na [supabase.com](https://supabase.com) (besplatan).
2. *New project*:
   - **Name**: po klubu (kod nas `evidencija-kluba`)
   - **Database password**: izaberi i **sačuvaj ga** — kasnije se ne vidi.
   - **Region**: `Central EU (Frankfurt)` — podaci maloletnika treba da stoje
     u EU, a i najbliži je.
3. Sačekaj minut-dva dok se projekat ne napravi.

## 2. Šema

*SQL Editor* → *New query* → nalepi ceo sadržaj datoteke
[`shema.sql`](shema.sql) → **Run**.

Treba da piše `Success`. Time su napravljene tabele, pravila pristupa (jedan
klub ne vidi tuđe igrače) i funkcija koja pazi da stariji zapis ne pregazi
noviji.

## 3. Prijava mejlom

*Authentication* → *Providers* → **Email**:

- **Enable email provider**: uključeno
- **Allow new users to sign up**: **isključeno** — nalog trenera pravi vlasnik
  (*Authentication* → *Users* → *Add user*). Baza i bez toga ne pušta
  nepoznatog do dece, ali nema razloga da se iko sa strane registruje.
- **Confirm email**: može da ostane uključeno; kod *Add user* se označi
  **Auto Confirm User**, pa trener ne čeka poruku
- *Authentication* → *URL Configuration* → **Site URL**:
  `https://beep-test.baneso12.workers.dev`

## 4. Adresa i javni ključ

*Project Settings* → *API Keys*:

- **Project URL** — oblika `https://xxxxxxxx.supabase.co`
- **Publishable key** — počinje sa `sb_publishable_`

Oba stoje na vrhu `js/server.js` i smeju tu da budu: sami ne otvaraju ništa, jer
pravila u bazi traže prijavu. **Secret key (`sb_secret_...`) ne ide nikome i
nikad u aplikaciju** — on zaobilazi sva pravila pristupa.

## 5. Klub i treneri

Prvo nalog: *Authentication* → *Users* → *Add user* → *Create new user*. Onda:

```sql
insert into klub (naziv) values ('SKU Elbraco Basketball') returning id;

insert into trener (id, klub_id, ime, uloga)
select u.id, k.id, 'Ime trenera', 'vlasnik'
from auth.users u, klub k
where u.email = 'tvoja@adresa.com'
  and k.naziv = 'SKU Elbraco Basketball';
```

Svaki sledeći trener: vlasnik mu napravi nalog, pa isti upis sa njegovom
adresom i ulogom `'trener'`. Trener ne može sam sebe da upiše ni da promeni
svoju ulogu.

## Kako radi sinhronizacija

Server svakom upisu daje redni broj, a telefon pamti do kog je stigao. Pri
sledećem povezivanju:

1. **povuče** sve sa većim rednim brojem,
2. **spoji** sa svojim — pobeđuje zapis sa novijim vremenom izmene,
3. **pošalje** ono što server nema, pa još jednom povuče ono što je server ispravio.

Redni broj, a ne vreme: testiranje urađeno bez mreže u ponedeljak i poslato u
petak inače ne bi stiglo do trenera koji se povezao u sredu.

Ide samo: posle izmene, kad se aplikacija otvori i kad se vrati mreža. Usred
beep testa nikad. Trener ne dodaje decu i ne menja im ime, datum rođenja i pol —
to drži i aplikacija i baza.

Brisanje se ne briše nego obeležava, inače bi obrisan igrač vaskrsnuo sa
drugog telefona pri prvoj sinhronizaciji.

Spaja se **ceo zapis**, ne polje po polje. Ako dva trenera istog dana menjaju
istog igrača — jedan upiše visinu, drugi broj dresa — ostaje ono što je
upisano kasnije, a ranija izmena se gubi. Za evidenciju u kojoj se igrač
menja retko to je pošteno pravilo; da je reč o zapisu koji se menja često,
morali bismo da spajamo polje po polje, što je znatno složenije.

## Cena

Besplatan nivo pokriva klub bez muke: 500 MB baze i 50.000 mesečnih prijava.
Cela evidencija jednog kluba sa desetak testiranja godišnje meri se u
megabajtima. Plaćeni nivo (25 $ mesečno) postaje potreban tek kad se pređe na
više klubova.

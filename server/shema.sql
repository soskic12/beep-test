-- Šema za zajedničku evidenciju kluba (Supabase / PostgreSQL).
--
-- Zamisao: aplikacija i dalje radi bez mreže i drži svoje zapise onakve kakvi
-- jesu. Server je ostava i poštar, ne gospodar oblika podataka — zato ceo
-- zapis stoji kao JSON, isti onaj koji aplikacija već ima. Tako dodavanje
-- novog testa ne traži izmenu baze.
--
-- Ono što jeste u kolonama je ono po čemu se traži i po čemu se odlučuje:
-- kom klubu zapis pripada, kad je poslednji put menjan i da li je obrisan.
--
-- Pokreće se jednom, u Supabase → SQL Editor → New query → Run.

-- ---------------------------------------------------------------- klub

create table if not exists klub (
  id          uuid primary key default gen_random_uuid(),
  naziv       text not null,
  napravljen  timestamptz not null default now()
);

-- Trener je nalog. Vezuje se za Supabase prijavu i za tačno jedan klub.
create table if not exists trener (
  id          uuid primary key references auth.users on delete cascade,
  klub_id     uuid references klub on delete cascade,
  ime         text,
  uloga       text not null default 'trener'
                check (uloga in ('vlasnik', 'trener')),
  napravljen  timestamptz not null default now()
);

-- Kom klubu pripada onaj ko je upravo prijavljen.
-- security definer: funkcija sme da pročita tabelu trener i kad pravila
-- pristupa to korisniku ne bi dozvolila — inače bi pravila zavisila sama od
-- sebe i ništa se ne bi videlo.
create or replace function moj_klub()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select klub_id from trener where id = auth.uid()
$$;

-- Uloga prijavljenog: 'vlasnik', 'trener' ili null ako nije ničiji trener.
create or replace function moja_uloga()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select uloga from trener where id = auth.uid()
$$;

-- ------------------------------------------------------------ evidencija

-- id je text, ne uuid: aplikacija radi i u pregledačima bez crypto.randomUUID,
-- gde sama pravi oznake oblika "id-mfx2...".
create table if not exists igrac (
  id         text primary key,
  klub_id    uuid not null references klub on delete cascade,
  podaci     jsonb not null,
  izmenjen   timestamptz not null,
  obrisan    boolean not null default false
);

create table if not exists testiranje (
  id         text primary key,
  klub_id    uuid not null references klub on delete cascade,
  podaci     jsonb not null,
  izmenjen   timestamptz not null,
  obrisan    boolean not null default false,
  -- izvučeno iz JSON-a da se po njemu može tražiti i izveštavati,
  -- bez razbijanja zapisa na kolone
  vrsta      text generated always as (podaci ->> 'vrsta') stored,
  -- datum ostaje tekst (ISO, uvek UTC, pa se redom i poredi): Postgres ne
  -- dozvoljava pretvaranje u vreme u izračunatoj koloni
  datum      text generated always as (podaci ->> 'datum') stored
);

create index if not exists testiranje_klub_vrsta on testiranje (klub_id, vrsta);

-- ------------------------------------------------- redni broj prispeća

-- Svaki upis dobija redni broj, a telefon pamti do kog je stigao. Vreme izmene
-- za to ne valja: testiranje urađeno bez mreže u ponedeljak, a poslato u petak,
-- ne bi nikad stiglo do trenera koji se povezao u sredu.
create sequence if not exists sinh_redni;

alter table igrac      add column if not exists redni bigint not null default 0;
alter table testiranje add column if not exists redni bigint not null default 0;

create index if not exists igrac_klub_redni on igrac (klub_id, redni);
create index if not exists testiranje_klub_redni on testiranje (klub_id, redni);

-- Brava drži upise u redu do kraja transakcije. Bez nje bi broj 6 mogao da se
-- vidi pre broja 5, pa bi telefon preskočio peticu zauvek.
create or replace function stavi_redni() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('sinh_redni'));
  new.redni := nextval('sinh_redni');
  return new;
end $$;

create trigger stavi_redni before insert or update on igrac
  for each row execute function stavi_redni();
create trigger stavi_redni before insert or update on testiranje
  for each row execute function stavi_redni();

-- --------------------------------------------------------- ko šta sme

alter table klub       enable row level security;
alter table trener     enable row level security;
alter table igrac      enable row level security;
alter table testiranje enable row level security;

-- Trener vidi samo svoj klub i samo evidenciju svog kluba. Ovo nije udobnost
-- nego granica: bez ovoga bi jedan nalog mogao da pročita tuđe igrače.
create policy "svoj klub" on klub
  for select using (id = moj_klub());

create policy "svoj nalog" on trener
  for select using (id = auth.uid() or klub_id = moj_klub());

-- Trenere dodaje i menja samo vlasnik, i samo u svom klubu. Da svako može da
-- upiše sam sebe, prijavljen korisnik bi sebi dodelio klub i ulogu vlasnika i
-- video svu decu. Prvi vlasnik se upisuje ručno, na dnu ove datoteke.
create policy "trenere dodaje vlasnik" on trener
  for insert with check (moja_uloga() = 'vlasnik' and klub_id = moj_klub());
create policy "trenere menja vlasnik" on trener
  for update using (moja_uloga() = 'vlasnik' and klub_id = moj_klub())
  with check (moja_uloga() = 'vlasnik' and klub_id = moj_klub());
create policy "trenere uklanja vlasnik" on trener
  for delete using (moja_uloga() = 'vlasnik' and klub_id = moj_klub() and id <> auth.uid());

create policy "igraci svog kluba" on igrac
  for all using (klub_id = moj_klub()) with check (klub_id = moj_klub());

create policy "testiranja svog kluba" on testiranje
  for all using (klub_id = moj_klub()) with check (klub_id = moj_klub());

-- ------------------------------------------------------ slanje izmena

-- Upis sa servera kao sudijom: stariji zapis ne sme da pregazi noviji, čak ni
-- kad telefon danima nije bio na mreži pa šalje zastarelo stanje.
create or replace function sinh_upisi(zapisi jsonb, tabela text)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  upisano integer := 0;
  klub uuid := moj_klub();
begin
  if klub is null then
    raise exception 'nalog nije vezan ni za jedan klub';
  end if;

  -- ista brava kao u stavi_redni, ali pre prvog reda: dva telefona koja šalju
  -- iste zapise drugim redom inače bi čekala jedan drugog
  perform pg_advisory_xact_lock(hashtext('sinh_redni'));

  if tabela = 'igrac' then
    insert into igrac (id, klub_id, podaci, izmenjen, obrisan)
    select z ->> 'id', klub, z -> 'podaci', (z ->> 'izmenjen')::timestamptz,
           coalesce((z ->> 'obrisan')::boolean, false)
    from jsonb_array_elements(zapisi) as z
    on conflict (id) do update
      set podaci = excluded.podaci,
          izmenjen = excluded.izmenjen,
          obrisan = excluded.obrisan
      where excluded.izmenjen > igrac.izmenjen;
    get diagnostics upisano = row_count;

  elsif tabela = 'testiranje' then
    insert into testiranje (id, klub_id, podaci, izmenjen, obrisan)
    select z ->> 'id', klub, z -> 'podaci', (z ->> 'izmenjen')::timestamptz,
           coalesce((z ->> 'obrisan')::boolean, false)
    from jsonb_array_elements(zapisi) as z
    on conflict (id) do update
      set podaci = excluded.podaci,
          izmenjen = excluded.izmenjen,
          obrisan = excluded.obrisan
      where excluded.izmenjen > testiranje.izmenjen;
    get diagnostics upisano = row_count;

  else
    raise exception 'nepoznata tabela: %', tabela;
  end if;

  return upisano;
end;
$$;

-- ------------------------------------------------------ povlačenje izmena

-- Sve što je u klubu stiglo posle rednog broja `od`, redom. Uz to ide i ko je
-- prijavljen, da aplikacija zna ulogu i da ne pomeša dva kluba.
create or replace function sinh_povuci(od bigint, najvise integer default 200)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with novo as (
    select * from (
      select redni, 'igrac' as tabela, podaci from igrac
      where klub_id = moj_klub() and redni > od
      union all
      select redni, 'testiranje', podaci from testiranje
      where klub_id = moj_klub() and redni > od
    ) sve
    order by redni
    limit najvise
  )
  select jsonb_build_object(
    'nalog', (select jsonb_build_object('ime', t.ime, 'uloga', t.uloga, 'klub', k.naziv, 'klubId', k.id)
              from trener t join klub k on k.id = t.klub_id where t.id = auth.uid()),
    'zapisi', coalesce((select jsonb_agg(jsonb_build_object('tabela', tabela, 'podaci', podaci) order by redni)
                        from novo), '[]'::jsonb),
    'redni', coalesce((select max(redni) from novo), od),
    'imaJos', (select count(*) from novo) = najvise
  )
$$;

-- ------------------------------------------------------------- dozvole

-- Novi Supabase projekti ne otvaraju tabele sami, a stariji ih otvaraju svima.
-- Zato ovde piše izričito: prijavljen dolazi do tabela (a pravila gore određuju
-- do kojih redova), neprijavljen ni do čega.
revoke all on klub, trener, igrac, testiranje from anon, authenticated;
grant select on klub to authenticated;
grant select, insert, update, delete on trener, igrac, testiranje to authenticated;

revoke all on sequence sinh_redni from anon, authenticated;
revoke all on function stavi_redni() from public, anon, authenticated;

revoke all on function moj_klub(), moja_uloga(), sinh_upisi(jsonb, text), sinh_povuci(bigint, integer) from public, anon;
grant execute on function moj_klub(), moja_uloga(), sinh_upisi(jsonb, text), sinh_povuci(bigint, integer) to authenticated;

-- ------------------------------------------------- prvi klub i prvi trener
--
-- Nalog se prvo napravi (Authentication → Users → Add user), pa se pusti ovo,
-- sa svojom adresom:
--
--   insert into klub (naziv) values ('SKU Elbraco Basketball')
--   returning id;
--
--   insert into trener (id, klub_id, ime, uloga)
--   select u.id, k.id, 'Ime trenera', 'vlasnik'
--   from auth.users u, klub k
--   where u.email = 'adresa@primer.com' and k.naziv = 'SKU Elbraco Basketball';
--
-- Svaki sledeći trener se dodaje istim upisom, sa ulogom 'trener'.

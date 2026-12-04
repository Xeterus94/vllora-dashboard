# Vllora Dashboard — ce merge și ce nu

*Pe limbaj simplu. Fără cifre inventate: tot ce scrie aici a fost verificat în cod,
nu luat din descrieri vechi.*

---

## Povestea pe scurt

Vllora Dashboard e un **atacator** (un fel de „cutie de scule”) pentru cineva care face
site-uri pentru alți oameni. Are trei camere:

1. **Camera mea** (`/hub/`) — aici țin evidența clienților: cine sunt, cât plătesc,
   când le expiră abonamentul.
2. **Camera tehnică** (`/portal-admin/`) — aici mă uit „sub capotă” la fiecare site:
   editare de conținut, poze, vizite, acces.
3. **Camera clientului** — nu mai e o cameră a mea! Am dat clientului un **robinet**
   cu date (API-ul). Site-ul lui trage apă de la robinet și își arată singur datele.

Această ultimă parte e noutatea: înainte clientul intra într-o cameră a mea
(`/admin`), ceea ce arăta urât și amesteca lucrurile. Acum camera aceea **nu mai
există** — e zidită.

---

## ✅ Ce merge

### Camera mea — `/hub/`

| Ce face | Cum se vede |
|---|---|
| Mă loghez doar eu (șeful, super-admin) | email + parolă, sau „Intră cu Google” |
| Țin lista de clienți | tabel cu stare (activ / suspendat), plan, preț |
| Văd banii | câte abonamente am, cât încasez pe lună (MRR), grafic |
| Facturez | factură la Oblio (contabilitate românească), PDF, trimis pe email |
| Îi dau clientului o cheie de acces | licență `vllora_live_…`, criptată pe disc |
| Opresc un site care nu plătește | „kill-switch”: site-ul întreabă și află că e oprit |
| Intru pe site-ul clientului fără să-l întreb parola | link semnat, valabil 60 de secunde |
| Văd ce am făcut | jurnal de operațiuni (audit) |
| Primesc alerte | clientul nu a mai dat semnal de 24h, factură neplătită etc. |

Testele automate spun clar: sesiune, licențe, kill-switch, SSO, facturare Oblio — toate
verificate (testele 1–12).

### Camera tehnică — `/portal-admin/`

| Ce face | Detalii |
|---|---|
| Mă loghez ca administrator al platformei | cont separat de clienți |
| Văd toate site-urile | listă, detalii, statistici |
| Schimb ce scrie pe site | titluri, texte, telefon, program, servicii |
| Banda de imagini și documente | galerie (max. 20), documente (max. 10), 16 servicii, 14 rânduri de program |
| Produse (pentru magazine) | max. 200, cu reducere în procente și „bestseller” |
| Recenzii | max. 200, se pot șterge |
| Previzualizare | văd site-ul într-un cadru, ca să nu public pe nevăzute |
| Creez un site nou | aleg tipul (prezentare / programări / magazin etc.) și portalul se potrivește |
| Import „de pe site” | trag textele de pe site-ul existent, ca punct de pornire |
| Dau drepturi pe cont | cinstit: conținut, poze, statistici, notițe, acces |
| Văd vizitele | pagini vizitate, surse de trafic, vizitatori acum |
| Verific certificatul SSL | doar citesc starea, nu îl schimb |

### Robinetul pentru client — API-ul

Aici e partea cea mai importantă pentru noul mod de lucru. Clientul (adică site-ul lui)
poate:

- să se logheze și să stea logat (cookie sigur, nu token pus în browser)
- să spună „dă-mi parola nouă” pe email
- să citească și să scrie conținutul site-ului
- să încarce poze
- să vadă statisticile
- să trimită date despre vizite de pe site
- să întrebe „licența mea e validă?”

Și e sigur: dacă cineva încearcă să scrie de pe alt domeniu, primește refuz (403). Dacă
ghicește parola, e blocat după 5 încercări într-un sfert de oră. Toate astea sunt
testate.

### Lucruri „de infrastructură” făcute bine

- Construcția (build) separat: site-ul clientului primește **doar** ce are nevoie, nu tot.
- Site-ul unui client **nu mai poate** deschide `/admin`, `/administrator`, `/assets` —
  răspunde „nu există”. Asta e intenționat, s-a făcut în pasul 1.
- 39 de teste automate + 5 teste care chiar deschid un browser. Trec toate.
- Documentație de integrare scrisă (inclusiv un prompt gata de dat unui AI).

---

## ⚠️ Ce merge, dar cu o limită

| Lucru | Limita reală |
|---|---|
| „Modul de mentenanță” | oprește complet site-ul, dar **nu are pagină personalizată** „revin în 5 minute”; clientul vede doar refuz |
| „Publică modificările în așteptare” | **nu există o listă de modificări în așteptare**; conținutul se salvează direct. Butonul te duce în editor, nu afișează un număr de modificări |
| Cereri de conținut de la client | marcat **„Neconectat”** — nu există încă unde să primească cereri. A fost lăsat vizibil pe gol, în loc să afișeze numere ghicite |
| Linkurile din hub către site-ul clientului | depind de Cloudflare; dacă zona nu e accesibilă tokenului, rutele se adaugă de mână (o dată per client) |
| Certificat SSL | doar se citește; dacă lipsește tokenul Cloudflare, răspunde „neconfigurat” |
| Resetare parolă pe email | cere cheie Resend (cont de trimitere emailuri); fără ea, linkul nu pleacă prin poștă |

---

## ❌ Ce nu merge încă / nu există

1. **Site-ul clientului nu e construit de noi.** API-ul e gata, dar pagina frumoasă de
   administrare pe care clientul o vede în browser trebuie făcută **în site-ul lui**.
   Am scris promptul pentru asta, dar codul acela nu e scris încă. ⬅️ *cel mai mare gol*
2. **Nu există notificări „push”** către client („cineva ți-a modificat site-ul”).
3. **Nu există facturare automată recurentă** — factura se emite când apeși tu.
4. **Nu există „backup / restaurează o versiune veche”** a conținutului. Istoricul de
   versiuni există doar ca număr de versiune (`revision`) pentru a evita suprascrierea
   din două locuri deodată.
5. **Nu există aplicație de telefon** și nici nu e nevoie.
6. **Fără chei Cloudflare configurate**, unele funcții se opresc frumos („neconfigurat”),
   nu crapă — dar nici nu lucrează.

---

## 🧸 Cum să i-o explici unui copil de 10 ani

> Închipuie-ți un imobiliar (sau un „diriginte de site-uri”).
>
> **Camera 1 — biroul lui.** Are un tabel cu toți chiriașii: cine stă, cât plătește,
> când îi vine factura. Dacă nu plătește, poate încuia ușa. Poate trimite factura pe
> email. Merge.
>
> **Camera 2 — atelierul.** Aici repară și îmbracă fiecare casă: schimbă perdelele
> (textele), pune poze pe pereți, adaugă produse în vitrină. Are o fereastră mare prin
> care vede cum arată casa înainte să dea drumul la lumină. Merge.
>
> **Camera 3 — ghereta de la poartă.** Chiriașul nu mai intră în biroul lui! Are o
> gheretă mică (robinetul = API-ul) de unde cere: „dă-mi perdelele mele”, „schimbă
> perdeaua”, „câte persoane au trecut azi”. Ghereta e păzită: dacă strigă de la altă
> casă, nu i se răspunde; dacă greșește cheia de 5 ori, e lăsat să aștepte.
>
> **Ce lipsește?** Chiriașul are ghereta, dar **nu are încă mobilă** — adică pagina
> frumoasă de administrare din casa lui. Am scris rețeta pentru ea (promptul), dar
> mobila trebuie construită acolo, de cine lucrează la site-ul lui.
>
> **Și ce e stricat?** Nimic din ce am verificat. Doar trei lucruri sunt pe „hold”:
> pagina de „revin imediat” la mentenanță, cutia poștală pentru cererile clienților
> și ideea de a ține modificările „la vamă” înainte de publicare — toate trei sunt
> lăsate goale intenționat, ca să nu arătăm numere inventate.

---

## 🔍 Trei lucruri pe care le-am corectat azi, ca să nu te bazezi pe ele

Documentul de integrare conținea trei cifre greșite. Acum e corectat (commit `b75374a`):

| Scria | Corect |
|---|---|
| maximum 5 MB per fișier | **8 MB** |
| „3,2 MB din 50 MB” cotă | **200 MB** pe site |
| „serverul convertește în WebP” | **NU** — conversia o face browserul clientului; altfel serverul refuză cu 415 |

---

## Dacă mâine arunc toate fișierele pe care le-am curățat

Nimic nu se strică. Am șters doar bucăți de cod cu care **nimeni** nu vorbea (verificat
prin numărarea importurilor, nu prin ghicit) plus o arhivă de 495 KB de la începutul
proiectului. Testele trec la fel înainte și după.

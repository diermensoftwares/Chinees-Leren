# Chinees leren

Website om Chinees te leren met de woorden van HSK 1, 2 en 3: woorden, klanken en tonen, uitspraak, schrijven, verhalen en gesprekken. De stem en de uitspraakbeoordeling draaien volledig in de browser.

## Accounts instellen (Firebase)

1. Maak een project op https://console.firebase.google.com.
2. **Authentication › Sign-in method**: zet **E-mail/wachtwoord** aan.
3. **Authentication › Settings › Authorized domains**: voeg het domein van deze site toe.
4. **Firestore Database**: maak een database aan en plak bij **Rules** de inhoud van `firestore.rules`.
5. **Projectinstellingen › Jouw apps**: voeg een webapp toe en plak de configuratie in `firebase-config.js`.

Gebruikers loggen in met een naam en een wachtwoord. Er wordt geen e-mailadres gevraagd, dus een vergeten wachtwoord kan niet worden hersteld.

const UPDATED = 'December 5, 2026';

function Doc({ title, children }) {
  return (
    <article className="max-w-3xl flex flex-col gap-6">
      <div><h1 className="text-4xl sm:text-5xl">{title}</h1><p className="mt-2 opacity-60 text-sm">Last updated {UPDATED}</p></div>
      {children}
    </article>
  );
}
const S = ({ h, children }) => (
  <section className="flex flex-col gap-2"><h2 className="text-2xl font-bold">{h}</h2><div className="opacity-85 flex flex-col gap-2 leading-relaxed">{children}</div></section>
);

export function Terms() {
  return (
    <Doc title="Terms of Service">
      <p className="opacity-85">These terms cover the KTL Gaming website, a small private companion app for a Magic: The Gathering Commander league and tournament run among family and friends. By using it you agree to them.</p>
      <S h="Who can use it">
        <p>The app is for league members and invited guests. Players under 13 should only use it with a parent or guardian, who is responsible for their account.</p>
      </S>
      <S h="Your account">
        <p>You can sign in with an email address or with Discord. Keep your sign-in secure, and do not share your account. You can ask the organizer to delete your account at any time.</p>
      </S>
      <S h="Fair play and conduct">
        <p>Play fair and be kind at the table. Do not enter false results, fake purchases or points, tamper with other players' data, or try to break or overload the app. The organizer can correct or remove any entry and can remove an account that breaks these rules.</p>
      </S>
      <S h="Points, prizes and the Cash Shop">
        <p>League points, bonus points and Cash Shop balances are a game mechanic. They have no cash value, cannot be bought with real money, and cannot be exchanged or transferred outside the league. Prices, stock and prizes are set by the organizer and can change. Slab and prize draws are decided by the organizer's rules and random draws in the app. The organizer's decision on any ruling is final.</p>
      </S>
      <S h="Unofficial fan project">
        <p>This site is an unofficial fan project. It is not affiliated with, endorsed by, or sponsored by Wizards of the Coast, Hasbro, or Discord. Magic: The Gathering and related names are trademarks of Wizards of the Coast. Card and deck links point to third-party sites such as Moxfield, which have their own terms.</p>
      </S>
      <S h="No warranty">
        <p>The app is provided as is, as a free hobby project, with no promise that it will always be available or free of errors. Scores, brackets and suggestions it shows, including bracket suggestions from win turns, are guides only. The organizer and the table decide the actual ruling.</p>
      </S>
      <S h="Changes and contact">
        <p>These terms may change as the app grows, and the date above shows the latest version. Questions, requests or problems: contact the league organizer, Uncle T, on the league Discord server.</p>
      </S>
    </Doc>
  );
}

export function Privacy() {
  return (
    <Doc title="Privacy Policy">
      <p className="opacity-85">This explains what the KTL Gaming website collects, why, and what you can ask for. We keep it small on purpose: only what the league needs, nothing sold, no ads.</p>
      <S h="What we collect">
        <p><b>Sign-in details.</b> If you sign in with email, we store your email address and a password hash handled by Amazon Cognito. If you sign in with Discord, we receive your Discord user ID, username or display name, and your email address. We ask Discord only for the "identify" and "email" permissions.</p>
        <p><b>League activity.</b> Games you log (players, decks, winner, turn, bonus points), bracket settings, Cash Shop purchases and prize awards.</p>
        <p><b>Technical data.</b> Our hosting provider may keep standard server logs, such as IP address and browser type, for security and troubleshooting.</p>
      </S>
      <S h="What we do not collect">
        <p>We do not read your Discord messages, see your servers or friends, or post for you. We do not run ads, use advertising trackers, or sell or share your data for marketing.</p>
      </S>
      <S h="How we use it">
        <p>To sign you in, show your decks, points and results, run the league, and keep the app secure. Nothing is used for anything else.</p>
      </S>
      <S h="Where it is stored">
        <p>The site runs on Amazon Web Services in the United States. Sign-in data is held in Amazon Cognito. Some league data, such as logged games, purchases and bracket settings, is currently saved in your own browser on the device you use, and may later be stored in AWS so the whole league shares it. The site uses your browser's local storage for these settings and to keep you signed in. It does not use advertising cookies.</p>
      </S>
      <S h="Who can see it">
        <p>The league organizer can see accounts and league data. Other players can see names, decks, results and standings that are part of the league. We do not share your data with anyone outside the league, except our hosting providers (Amazon Web Services and Discord, when you choose Discord sign-in) as needed to run the service, or if the law requires it.</p>
      </S>
      <S h="Children">
        <p>The league includes young players. Accounts for anyone under 13 should be created and managed by a parent or guardian, who can ask for the data to be changed or deleted at any time.</p>
      </S>
      <S h="Keeping and deleting your data">
        <p>League records are kept while the league runs, so history and standings stay accurate. You can ask the organizer to correct or delete your account and data at any time. If you used Discord sign-in, you can also remove the app yourself in Discord under Settings, Authorized Apps. You can clear data saved in your browser by clearing the site's storage.</p>
      </S>
      <S h="Changes and contact">
        <p>If we change this policy, the date above will change. Questions or requests: contact the league organizer, Uncle T, on the league Discord server.</p>
      </S>
    </Doc>
  );
}

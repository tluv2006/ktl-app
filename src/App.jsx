import { useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import Schedule from './pages/Schedule.jsx';
import Standings from './pages/Standings.jsx';
import Decks from './pages/Decks.jsx';
import Wheel from './pages/Wheel.jsx';
import Gambit from './pages/Gambit.jsx';
import Modes from './pages/Modes.jsx';
import Rules from './pages/Rules.jsx';
import Brackets from './pages/Brackets.jsx';
import Home from './pages/Home.jsx';
import Life from './pages/Life.jsx';
import Shop from './pages/Shop.jsx';
import Vault from './pages/Vault.jsx';
import MyVault from './pages/MyVault.jsx';
import Trades from './pages/Trades.jsx';
import { Terms, Privacy } from './pages/Legal.jsx';
import { useAuth } from './auth.jsx';
import SignInGate from './components/SignInGate.jsx';
import World from './components/World.jsx';

const links = [
  ['/', 'Home'], ['/schedule', 'Schedule'], ['/rules', 'Rules'], ['/brackets', 'Brackets'], ['/standings', 'Standings'],
  ['/shop', 'Shop'], ['/my-vault', 'My Vault'], ['/trades', 'Trades'], ['/vault', 'Prize Vault'], ['/decks', 'Decks'], ['/wheel', 'Wheel'], ['/life', 'Life'], ['/gambit', 'Gambit Dice'], ['/modes', 'Mode Dice']
];

// Simple line icons for the phone tab bar and the More sheet.
const I = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  bag: 'M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  book: 'M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  cards: 'M7 4h10v16H7zM4 7v11M20 7v11',
  wheel: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4',
  dice: 'M5 5h14v14H5zM9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01',
  swords: 'M4 20l6-6M14 4h6v6L9 21l-3-3zM20 20l-6-6M10 4H4v6l3 3',
  d20: 'M12 2l9 5v10l-9 5-9-5V7zM12 2v20M3 7l18 10M21 7L3 17',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  swap: 'M7 7h13l-4-4M17 17H4l4 4'
};
const Icon = ({ d }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const tabs = [['/', 'Home', I.home], ['/schedule', 'Schedule', I.cal], ['/life', 'Life', I.heart], ['/shop', 'Shop', I.bag]];
const more = [['/my-vault', 'My Vault', I.box], ['/trades', 'Trades', I.swap], ['/vault', 'Prize Vault', I.swords], ['/standings', 'Standings', I.trophy], ['/decks', 'Decks', I.cards], ['/rules', 'Rules', I.book], ['/brackets', 'Brackets', I.layers],
  ['/wheel', 'Spin Wheel', I.wheel], ['/gambit', 'Gambit Dice', I.d20], ['/modes', 'Mode Dice', I.dice]];

const item = ({ isActive }) => (isActive ? 'menu-active' : '');

// Sign-in is optional. Flip to true to require it for the whole site.
const AUTH_ON = false;

function UserChip({ user }) {
  return (
    <div className="flex items-center gap-2" title={user.email}>
      <div className="avatar"><div className="w-8 rounded-full ring-2 ring-primary ring-offset-2 ring-offset-base-100 bg-base-300">
        {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="flex items-center justify-center h-full text-sm">{(user.name || '?')[0].toUpperCase()}</span>}
      </div></div>
      <span className="hidden 2xl:inline text-sm font-medium">{user.name}</span>
    </div>
  );
}

export default function App() {
  const { user, signOut } = useAuth();
  const loc = useLocation();
  const [sheet, setSheet] = useState(false);
  useEffect(() => { setSheet(false); window.scrollTo(0, 0); }, [loc.pathname]);
  if (AUTH_ON && !user) return <SignInGate />;
  const moreActive = more.some(([to]) => loc.pathname === to);
  return (
    <div className="min-h-screen">
      <World />
      <div className="app-shell">
        <div className="navbar topbar sticky top-0 z-30 px-3 sm:px-4 min-h-14">
          <div className="navbar-start w-auto flex-none">
            <NavLink to="/" className="flex items-center gap-2 ml-1"><img src="/img/ktl.png" alt="KTL" className="h-10 w-auto drop-shadow-[0_0_10px_#f4b94266]" /></NavLink>
          </div>
          <div className="navbar-center hidden xl:flex flex-1 justify-center min-w-0">
            <ul className="menu menu-horizontal gap-0 2xl:gap-0.5 px-0 [&_a]:px-1.5! 2xl:[&_a]:px-3!">
              {links.map(([to, label]) => <li key={to}><NavLink to={to} end={to === '/'} className={item}>{label}</NavLink></li>)}
            </ul>
          </div>
          <div className="navbar-end w-auto flex-none ml-auto gap-2">
            {user && user.isAdmin && <span className="badge badge-warning badge-sm">admin</span>}
            {user ? <><UserChip user={user} /><button className="btn btn-sm btn-outline" onClick={signOut}>Sign out</button></>
              : <NavLink to="/signin" className="btn btn-sm btn-warning">Sign in</NavLink>}
          </div>
        </div>

        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6"><div className="banner"><img src="/img/banner.webp" alt="KTL Magic: The Gathering League" /></div></div>
        <main key={loc.pathname} className="page-in max-w-6xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6 sm:gap-8">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/schedule" element={<Schedule />} />
            <Route path="/standings" element={<Standings />} />
            <Route path="/decks" element={<Decks />} />
            <Route path="/wheel" element={<Wheel />} />
            <Route path="/rules" element={<Rules />} />
            <Route path="/brackets" element={<Brackets />} />
            <Route path="/shop" element={<Shop />} />
            <Route path="/vault" element={<Vault />} />
            <Route path="/my-vault" element={<MyVault />} />
            <Route path="/trades" element={<Trades />} />
            <Route path="/battles" element={<Navigate to="/life" replace />} />
            <Route path="/signin" element={<SignInGate />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/life" element={<Life />} />
            <Route path="/gambit" element={<Gambit />} />
            <Route path="/modes" element={<Modes />} />
          </Routes>
        </main>
        <footer className="max-w-6xl mx-auto px-4 sm:px-6 pb-28 xl:pb-10 flex flex-wrap gap-4 text-sm opacity-60">
          <span>KTL Gaming · unofficial fan project</span>
          <NavLink to="/terms" className="link">Terms of Service</NavLink>
          <NavLink to="/privacy" className="link">Privacy Policy</NavLink>
          <span>Card art via Scryfall, by the credited artists</span>
        </footer>
      </div>

      {/* Phone tab bar */}
      <nav className="tabbar xl:hidden" aria-label="Main">
        {tabs.map(([to, label, d]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}><Icon d={d} /><span className="tab-label">{label}</span></NavLink>
        ))}
        <button type="button" className={moreActive || sheet ? 'active' : ''} onClick={() => setSheet(s => !s)} aria-expanded={sheet}><Icon d={I.more} /><span className="tab-label">More</span></button>
      </nav>
      {sheet && (
        <div className="fixed inset-0 z-[35] xl:hidden" onClick={() => setSheet(false)}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
          <div className="absolute left-3 right-3 bottom-[calc(64px+env(safe-area-inset-bottom))]" onClick={e => e.stopPropagation()}><div className="frame p-3 grid grid-cols-3 gap-2">
            {more.map(([to, label, d]) => (
              <NavLink key={to} to={to} className={({ isActive }) => 'flex flex-col items-center gap-1 rounded-box py-3 text-xs font-arcade uppercase tracking-wider [&_svg]:w-6 [&_svg]:h-6 ' + (isActive ? 'bg-primary/15 text-primary' : 'text-base-content/80 hover:bg-base-300')}>
                <Icon d={d} /><span>{label}</span>
              </NavLink>
            ))}
          </div></div>
        </div>
      )}
    </div>
  );
}

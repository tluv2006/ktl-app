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
import Votes from './pages/Votes.jsx';
import { Terms, Privacy } from './pages/Legal.jsx';
import { useAuth } from './auth.jsx';
import SignInGate from './components/SignInGate.jsx';
import World from './components/World.jsx';

// Header keeps only these; everything else lives in the side menu.
// The KTL logo at the top left is the Home button.
const links = [['/rules', 'Rules'], ['/gambit', 'Gambit Dice'], ['/modes', 'Mode Dice']];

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
  swap: 'M7 7h13l-4-4M17 17H4l4 4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  x: 'M6 6l12 12M18 6L6 18',
  down: 'M6 9l6 6 6-6',
  out: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10'
};
const Icon = ({ d }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const tabs = [['/', 'Home', I.home], ['/schedule', 'Schedule', I.cal], ['/life', 'Life', I.heart], ['/shop', 'Shop', I.bag]];
// Side menu (the ☰ button, and More on phones)
const sections = [
  ['League', [['/', 'Home', I.home], ['/schedule', 'Schedule', I.cal], ['/rules', 'Rules', I.book], ['/brackets', 'Brackets', I.layers], ['/standings', 'Standings', I.trophy], ['/votes', 'Votes', I.heart], ['/decks', 'Decks', I.cards]]],
  ['Play', [['/life', 'Life', I.heart], ['/wheel', 'Spin Wheel', I.wheel], ['/gambit', 'Gambit Dice', I.d20], ['/modes', 'Mode Dice', I.dice]]],
  ['Cards & points', [['/shop', 'Shop', I.bag], ['/trades', 'Trades', I.swap], ['/vault', 'Prize Vault', I.swords], ['/my-vault', 'My Vault', I.box]]]
];
const sideRoutes = sections.flatMap(([, l]) => l.map(([to]) => to));

const item = ({ isActive }) => (isActive ? 'menu-active' : '');

// Sign-in is optional. Flip to true to require it for the whole site.
const AUTH_ON = false;

function Avatar({ user }) {
  return (
    <div className="avatar"><div className="w-8 rounded-full ring-2 ring-primary ring-offset-2 ring-offset-base-100 bg-base-300">
      {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="flex items-center justify-center h-full text-sm">{(user.name || '?')[0].toUpperCase()}</span>}
    </div></div>
  );
}

// Profile name with a dropdown: My Vault, My Trades, Sign out.
function ProfileMenu({ user, signOut }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !e.target.closest('.profile-menu')) setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const row = 'flex items-center gap-3 [&_svg]:w-5 [&_svg]:h-5';
  return (
    <div className="profile-menu relative">
      <button type="button" className="btn btn-ghost btn-sm h-10 gap-2 px-2" onClick={() => setOpen(o => !o)} aria-haspopup="menu" aria-expanded={open} title={user.email}>
        <Avatar user={user} />
        <span className="hidden sm:inline max-w-36 truncate text-sm font-medium normal-case">{user.name}</span>
        <span className={'w-4 h-4 transition-transform ' + (open ? 'rotate-180' : '')}><Icon d={I.down} /></span>
      </button>
      {open && (
        <ul role="menu" className="menu absolute right-0 top-full mt-2 w-56 frame p-2 z-40 shadow-xl">
          <li className="menu-title flex-row items-center gap-2 normal-case">{user.name}{user.isAdmin && <span className="badge badge-warning badge-xs">admin</span>}</li>
          <li><NavLink to="/my-vault" className={row} role="menuitem"><Icon d={I.box} />My Vault</NavLink></li>
          <li><NavLink to="/trades" className={row} role="menuitem"><Icon d={I.swap} />My Trades</NavLink></li>
          <li><NavLink to="/shop" className={row} role="menuitem"><Icon d={I.bag} />Shop</NavLink></li>
          <li><button type="button" className={row} role="menuitem" onClick={signOut}><Icon d={I.out} />Sign out</button></li>
        </ul>
      )}
    </div>
  );
}

// Slide-in side menu from the left with every page.
function SideMenu({ open, onClose }) {
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open, onClose]);
  return (
    <div className={'fixed inset-0 z-50 ' + (open ? '' : 'pointer-events-none')} aria-hidden={!open}>
      <div className={'absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-200 ' + (open ? 'opacity-100' : 'opacity-0')} onClick={onClose} />
      <aside className={'side-menu absolute left-0 top-0 bottom-0 w-72 max-w-[85vw] bg-base-200 border-r border-primary/30 shadow-2xl flex flex-col transition-transform duration-200 ' + (open ? 'translate-x-0' : '-translate-x-full')} aria-label="All pages">
        <div className="flex items-center justify-between px-4 h-14 border-b border-base-300">
          <img src="/img/ktl.png" alt="KTL" className="h-9 w-auto" />
          <button type="button" className="btn btn-ghost btn-sm btn-square [&_svg]:w-5 [&_svg]:h-5" onClick={onClose} aria-label="Close menu"><Icon d={I.x} /></button>
        </div>
        <nav className="flex-1 overflow-y-auto p-2">
          {sections.map(([title, items]) => (
            <ul key={title} className="menu w-full">
              <li className="menu-title font-arcade tracking-wider">{title}</li>
              {items.map(([to, label, d]) => (
                <li key={to}><NavLink to={to} end={to === '/'} tabIndex={open ? 0 : -1} className={({ isActive }) => 'flex items-center gap-3 [&_svg]:w-5 [&_svg]:h-5 ' + (isActive ? 'menu-active' : '')}><Icon d={d} />{label}</NavLink></li>
              ))}
            </ul>
          ))}
        </nav>
      </aside>
    </div>
  );
}

export default function App() {
  const { user, signOut } = useAuth();
  const loc = useLocation();
  const [side, setSide] = useState(false);
  useEffect(() => { setSide(false); window.scrollTo(0, 0); }, [loc.pathname]);
  if (AUTH_ON && !user) return <SignInGate />;
  const moreActive = sideRoutes.includes(loc.pathname) && !tabs.some(([to]) => to === loc.pathname);
  return (
    <div className="min-h-screen">
      <World />
      <div className="app-shell">
        <div className="navbar topbar sticky top-0 z-30 px-3 sm:px-4 min-h-14">
          <div className="navbar-start w-auto flex-none gap-1">
            <button type="button" className="btn btn-ghost btn-square btn-sm [&_svg]:w-6 [&_svg]:h-6" onClick={() => setSide(true)} aria-label="Open menu" aria-expanded={side}><Icon d={I.menu} /></button>
            <NavLink to="/" end className="flex items-center gap-2 ml-1 rounded-lg transition hover:scale-105 hover:drop-shadow-[0_0_14px_#f4b942aa]" aria-label="Home" title="Home"><img src="/img/ktl.png" alt="KTL home" className="h-10 w-auto drop-shadow-[0_0_10px_#f4b94266]" /></NavLink>
          </div>
          <div className="navbar-center hidden md:flex flex-1 justify-center min-w-0">
            <ul className="menu menu-horizontal gap-1 px-0">
              {links.map(([to, label]) => <li key={to}><NavLink to={to} end={to === '/'} className={item}>{label}</NavLink></li>)}
            </ul>
          </div>
          <div className="navbar-end w-auto flex-none ml-auto gap-2">
            {user ? <ProfileMenu user={user} signOut={signOut} /> : <NavLink to="/signin" className="btn btn-sm btn-warning">Sign in</NavLink>}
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
            <Route path="/votes" element={<Votes />} />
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
        <button type="button" className={moreActive || side ? 'active' : ''} onClick={() => setSide(true)} aria-expanded={side}><Icon d={I.more} /><span className="tab-label">More</span></button>
      </nav>
      <SideMenu open={side} onClose={() => setSide(false)} />
    </div>
  );
}

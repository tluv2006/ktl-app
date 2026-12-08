import { useAuth } from '../auth.jsx';
export default function SignInGate() {
  const { ready, error, signIn, cfg } = useAuth();
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6 bg-base-100">
      <div className="card bg-base-200 shadow-xl w-full max-w-md">
        <div className="card-body gap-4 text-center">
          <div className="brand text-3xl font-bold tracking-wide">KTL GAMING</div>
          <p className="opacity-70">Alaska Commander week, Dec 26 to Jan 1. Sign in to see decks, spin the wheel and roll the dice.</p>
          {error && <div role="alert" className="alert alert-error text-sm">{error}</div>}
          {cfg && cfg.discord && <button className="btn btn-lg bg-[#5865F2] border-0 text-white hover:bg-[#4752c4]" onClick={() => signIn(false, 'Discord')}>Continue with Discord</button>}
          <button className="btn btn-warning btn-lg" disabled={!ready} onClick={() => signIn(false)}>{ready ? 'Sign in with email' : 'Loading...'}</button>
          <button className="btn btn-outline" disabled={!ready} onClick={() => signIn(true)}>Create an account</button>
          <p className="text-xs opacity-50">Use your email. You will get a code to confirm it. Ask Uncle T to make you an admin if you run a pod.</p>
        </div>
      </div>
    </div>
  );
}

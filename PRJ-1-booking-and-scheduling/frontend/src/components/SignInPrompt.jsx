import { useSession } from '../session.jsx';

// Shown wherever an action needs a signed-in person. Demo sign-in: pick a made-up person.
export default function SignInPrompt({ message = 'Sign in to continue.' }) {
  const { info, signIn } = useSession();
  const people = info?.identities ?? [];
  return (
    <div className="signin-prompt" role="group" aria-label="Sign in">
      <p>{message}</p>
      <p className="muted small">Demo sign-in. Pick a made-up person.</p>
      <div className="btn-row">
        {people.map((p) => (
          <button key={p.token} type="button" className="btn" onClick={() => signIn(p.token)}>{p.label}</button>
        ))}
        {!people.length && <span className="muted small">Sign-in is not available.</span>}
      </div>
    </div>
  );
}

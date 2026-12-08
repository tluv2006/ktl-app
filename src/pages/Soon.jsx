export default function Soon({ name }) {
  return (
    <div className="hero bg-base-200 rounded-box py-16">
      <div className="hero-content text-center">
        <div className="max-w-md">
          <h1 className="text-4xl font-bold">{name}</h1>
          <p className="py-4 opacity-70">This page is not ported to the local app yet. The draft version is in the Claude canvas.</p>
          <span className="badge badge-warning">Coming next</span>
        </div>
      </div>
    </div>
  );
}

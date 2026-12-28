// Midnight behind the app: fireworks of round dots above stepped rooftops.
// Styles and animations live in theme.css; this only renders the layers.
export function NewYearDecoration() {
  return (
    <div className="theme-decor">
      <div className="ny-burst b1" />
      <div className="ny-burst b2" />
      <div className="ny-burst b3" />
      <div className="ny-burst b4" />
      <div className="ny-rooftops" />
    </div>
  );
}

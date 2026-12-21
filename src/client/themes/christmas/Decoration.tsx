// Night sky behind the app: stars, moon, clouds, Santa, hills and snow.
// Styles and animations live in theme.css; this only renders the layers.
export function ChristmasDecoration() {
  return (
    <div className="theme-decor">
      <div className="xmas-stars" />
      <div className="xmas-moon" />
      <div className="xmas-cloud c3" />
      <div className="xmas-santa">
        <div className="xmas-santa-arc" />
      </div>
      <div className="xmas-cloud c1" />
      <div className="xmas-cloud c2" />
      <div className="xmas-hills" />
      <div className="xmas-snow" />
    </div>
  );
}

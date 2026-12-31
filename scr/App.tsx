export default function App() {
  return (
    <iframe
      src="./game/index.html"
      title="Eat the Earth"
      allow="autoplay; fullscreen; gamepad"
      allowFullScreen
      onLoad={(e) => e.currentTarget.focus()}
      className="fixed inset-0 h-full w-full border-0 bg-black"
    />
  );
}

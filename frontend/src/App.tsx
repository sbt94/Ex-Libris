import AuthGate from "./AuthGate";
import Library from "./Library";

export default function App() {
  return (
    <AuthGate>
      <Library />
    </AuthGate>
  );
}

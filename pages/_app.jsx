import "../styles/spellcaster.css";
import "../styles/adventure.css";
import { ThemeMusic } from "../components/ThemeMusic";

export default function App({ Component, pageProps }) {
  return <ThemeMusic><Component {...pageProps} /></ThemeMusic>;
}

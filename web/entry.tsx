import { createRoot } from "react-dom/client";
import { Studio } from "./studio";

const root = document.getElementById("root");
if (root) createRoot(root).render(<Studio />);

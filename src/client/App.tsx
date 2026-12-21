import { BrowserRouter, Route, Routes, useParams } from "react-router";
import { PartiesPage } from "./admin/PartiesPage";
import { PartyAdminPage } from "./admin/PartyAdminPage";
import { PeoplePage } from "./admin/PeoplePage";
import { ToastProvider } from "./components/Toast";
import { HomePage } from "./pages/HomePage";
import { LinkInvalidPage, NotFoundPage, TooManyTriesPage } from "./pages/MessagePages";
import { PartyPage } from "./pages/PartyPage";

/** A fresh page per party, so switching parties never shows the old one. */
function PartyRoute() {
  const { partyId = "" } = useParams();
  return <PartyPage key={partyId} />;
}

function AdminPartyRoute() {
  const { partyId = "" } = useParams();
  return <PartyAdminPage key={partyId} />;
}

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/p/:partyId" element={<PartyRoute />} />
          <Route path="/link-invalid" element={<LinkInvalidPage />} />
          <Route path="/too-many-tries" element={<TooManyTriesPage />} />
          <Route path="/admin" element={<PartiesPage />} />
          <Route path="/admin/people" element={<PeoplePage />} />
          <Route path="/admin/parties/:partyId" element={<AdminPartyRoute />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

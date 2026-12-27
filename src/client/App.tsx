import { BrowserRouter, Route, Routes, useParams } from "react-router";
import { PartiesPage } from "./admin/PartiesPage";
import { PartyAdminPage } from "./admin/PartyAdminPage";
import { PeoplePage } from "./admin/PeoplePage";
import { ToastProvider } from "./components/Toast";
import { HomePage } from "./pages/HomePage";
import {
  GoogleProblemPage,
  LinkInvalidPage,
  NotConnectedPage,
  NotFoundPage,
  TooManyTriesPage,
} from "./pages/MessagePages";
import { PartyPage, type PartyTab } from "./pages/PartyPage";

/** A fresh page per party, so switching parties never shows the old one. Switching tabs keeps it. */
function PartyRoute({ tab }: { tab: PartyTab }) {
  const { partyId = "" } = useParams();
  return <PartyPage key={partyId} tab={tab} />;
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
          <Route path="/p/:partyId" element={<PartyRoute tab="dishes" />} />
          <Route path="/p/:partyId/shopping" element={<PartyRoute tab="shopping" />} />
          <Route path="/link-invalid" element={<LinkInvalidPage />} />
          <Route path="/too-many-tries" element={<TooManyTriesPage />} />
          <Route path="/not-connected" element={<NotConnectedPage />} />
          <Route path="/google-problem" element={<GoogleProblemPage />} />
          <Route path="/admin" element={<PartiesPage />} />
          <Route path="/admin/people" element={<PeoplePage />} />
          <Route path="/admin/parties/:partyId" element={<AdminPartyRoute />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

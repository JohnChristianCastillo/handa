import { BrowserRouter, Route, Routes, useParams } from "react-router";
import { PartiesPage } from "./admin/PartiesPage";
import { PartyAdminPage } from "./admin/PartyAdminPage";
import { PeoplePage } from "./admin/PeoplePage";
import { ScrollToTop } from "./components/ScrollToTop";
import { ToastProvider } from "./components/Toast";
import { AboutPage } from "./pages/AboutPage";
import { AccountPage } from "./pages/AccountPage";
import { ConnectedPage, WelcomePage } from "./pages/Google";
import { HomePage } from "./pages/HomePage";
import { CalendarPage } from "./pages/Calendar";
import { DayPage } from "./pages/CalendarDay";
import { KitchenArea } from "./pages/Kitchen";
import { KitchenSharingPage } from "./pages/KitchenSharing";
import { KitchenShoppingPage } from "./pages/KitchenShopping";
import {
  GoogleProblemPage,
  StopEmailsPage,
  LinkInvalidPage,
  LinkReplacedPage,
  NotConnectedPage,
  NotFoundPage,
  TooManyTriesPage,
} from "./pages/MessagePages";
import { PartyPage, type PartyTab } from "./pages/PartyPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { RecipePage } from "./pages/RecipePage";
import { RecipesPage } from "./pages/RecipesPage";

/** A fresh page per party, so switching parties never shows the old one. Switching tabs keeps it. */
function PartyRoute({ tab }: { tab: PartyTab }) {
  const { partyId = "" } = useParams();
  return <PartyPage key={partyId} tab={tab} />;
}

/** A fresh page per recipe, so the scale starts at 1x again. */
function RecipeRoute() {
  const { recipeId = "" } = useParams();
  return <RecipePage key={recipeId} recipeId={recipeId} />;
}

function AdminPartyRoute() {
  const { partyId = "" } = useParams();
  return <PartyAdminPage key={partyId} />;
}

export function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <ScrollToTop />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/parties" element={<HomePage />} />
          <Route element={<KitchenArea />}>
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/calendar/:day" element={<DayPage />} />
            <Route path="/shopping" element={<KitchenShoppingPage />} />
            <Route path="/kitchen/sharing" element={<KitchenSharingPage />} />
            <Route path="/recipes" element={<RecipesPage />} />
            <Route path="/recipes/:recipeId" element={<RecipeRoute />} />
          </Route>
          <Route path="/p/:partyId" element={<PartyRoute tab="dishes" />} />
          <Route path="/p/:partyId/shopping" element={<PartyRoute tab="shopping" />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/connected" element={<ConnectedPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/link-invalid" element={<LinkInvalidPage />} />
          <Route path="/link-replaced" element={<LinkReplacedPage />} />
          <Route path="/too-many-tries" element={<TooManyTriesPage />} />
          <Route path="/not-connected" element={<NotConnectedPage />} />
          <Route path="/google-problem" element={<GoogleProblemPage />} />
          <Route path="/stop-emails" element={<StopEmailsPage />} />
          <Route path="/admin" element={<PartiesPage />} />
          <Route path="/admin/people" element={<PeoplePage />} />
          <Route path="/admin/parties/:partyId" element={<AdminPartyRoute />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

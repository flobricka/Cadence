import { Navigate, Route, Routes } from "react-router-dom";

import { AuthProvider } from "./auth/AuthContext";
import { LoginPage } from "./auth/LoginPage";
import { RequireAuth } from "./auth/RequireAuth";
import { AppShell } from "./layout/AppShell";
import { SettingsProvider } from "./lib/settings";
import { ActivityDetailPage } from "./views/ActivityDetailPage";
import { ActivityListPage } from "./views/ActivityListPage";
import { DashboardPage } from "./views/DashboardPage";
import { KpisPage } from "./views/KpisPage";
import { SyncSettingsPage } from "./views/SyncSettingsPage";
import { TrainingPlanPage } from "./views/TrainingPlanPage";

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          element={
            <RequireAuth>
              <SettingsProvider>
                <AppShell />
              </SettingsProvider>
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="kpis" element={<KpisPage />} />
          <Route path="activities" element={<ActivityListPage />} />
          <Route path="activities/:id" element={<ActivityDetailPage />} />
          <Route path="plan" element={<TrainingPlanPage />} />
          <Route path="sync" element={<SyncSettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  );
}

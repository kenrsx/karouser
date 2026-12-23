import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router";
import "./app.css";
import { DraftPage } from "./DraftPage.tsx";
import { Home } from "./Home.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <BrowserRouter>
        <div className="mx-auto max-w-4xl p-6 text-neutral-900">
          <header className="mb-6">
            <Link to="/" className="text-xl font-semibold">
              Karouser
            </Link>
          </header>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/drafts/:id" element={<DraftPage />} />
          </Routes>
        </div>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

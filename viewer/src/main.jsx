import { createRoute, createRootRoute, createRouter, Outlet, RouterProvider, useNavigate, useSearch } from "@tanstack/react-router";
import React from "react";
import { createRoot } from "react-dom/client";
import { OrganismPage } from "./OrganismPage.jsx";
import { readImpactData } from "./impactData.js";
import "./styles.css";

const impactData = readImpactData();

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

let indexRoute;
let artifactRoute;

function OrganismRoute() {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();

  return (
    <OrganismPage
      data={impactData}
      scope={search.scope}
      setScope={(scope) => navigate({ search: (previous) => ({ ...previous, scope }) })}
    />
  );
}

indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search) => ({
    scope:
      search.scope === "full" || search.scope === "impact"
        ? search.scope
        : impactData.meta.organismScope || "impact",
  }),
  component: OrganismRoute,
});

artifactRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$",
  validateSearch: (search) => ({
    scope:
      search.scope === "full" || search.scope === "impact"
        ? search.scope
        : impactData.meta.organismScope || "impact",
  }),
  component: OrganismRoute,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, artifactRoute]),
});

createRoot(document.getElementById("root")).render(<RouterProvider router={router} />);

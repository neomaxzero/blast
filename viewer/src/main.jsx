import { createRoute, createRootRoute, createRouter, Outlet, RouterProvider, useNavigate, useSearch } from "@tanstack/react-router";
import React from "react";
import { createRoot } from "react-dom/client";
import { OrganismPage } from "./OrganismPage.jsx";
import { readImpactData } from "./impactData.js";
import { DEFAULT_VISUALIZATION_ALGORITHM, isVisualizationAlgorithm } from "./visualizationAlgorithms.js";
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
      visualization={search.viz}
      setScope={(scope) => navigate({ search: (previous) => ({ ...previous, scope }) })}
      setVisualization={(viz) => navigate({ search: (previous) => ({ ...previous, viz }) })}
    />
  );
}

function validatedScope(search) {
  if (search.scope === "full" || search.scope === "impact" || search.scope === "health") {
    return search.scope;
  }
  return impactData.meta.organismScope || "impact";
}

function validatedVisualization(search) {
  return isVisualizationAlgorithm(search.viz) ? search.viz : DEFAULT_VISUALIZATION_ALGORITHM;
}

indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: (search) => ({
    scope: validatedScope(search),
    viz: validatedVisualization(search),
  }),
  component: OrganismRoute,
});

artifactRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$",
  validateSearch: (search) => ({
    scope: validatedScope(search),
    viz: validatedVisualization(search),
  }),
  component: OrganismRoute,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, artifactRoute]),
});

createRoot(document.getElementById("root")).render(<RouterProvider router={router} />);

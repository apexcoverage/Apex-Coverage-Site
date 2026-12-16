import "server-only";

export function reviewPreviewRows(action: string): Record<string, unknown>[] {
  const sample = { name: "Sample Customer", email: "customer@example.test", phone: "2025550142", addressLine1: "100 Sample Avenue", city: "Raleigh", state: "NC", zip: "27601" };
  const vehicle = { year: "2021", make: "Ford", model: "Mustang", vin: "1FA00000000000001" };
  if (action === "listLeads") return [
    { id: 2, ...sample, ...vehicle, status: "Won", policyNumber: "DEMO-AUTO-0001", monthlyPremium: "89.00", coverage: "Sample Auto coverage", autoDraftPaidAt: Math.floor(Date.now() / 1000) - 172800 },
    { id: 3, ...vehicle, name: "Sample Pipeline Lead", email: "pipeline@example.test", status: "New", documentsReceived: false, requestReference: "PREVIEW-0001" },
  ];
  if (action === "listBuildReviews") return [
    { id: 4, ...sample, ...vehicle, status: "Active", policyNumber: "DEMO-BUILD-0001", monthlyPremium: "49.00", buildName: "Sample Build coverage" },
  ];
  return [];
}

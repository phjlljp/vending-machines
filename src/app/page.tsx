export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "4rem 1.5rem" }}>
      <h1 style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>Vending Ventures</h1>
      <p style={{ color: "#9aa7b8", marginTop: 0 }}>Operator Console — M0 scaffold</p>
      <p>Foundation is live. Fleet, inventory, and sales features land in the next milestones.</p>
      <ul style={{ lineHeight: 1.9 }}>
        <li>
          Health check: <code>/api/health</code>
        </li>
        <li>
          Data model: <code>Machine</code>, <code>Location</code>, <code>Product</code>,{" "}
          <code>InventorySlot</code>, <code>SalesTransaction</code>
        </li>
      </ul>
    </main>
  );
}

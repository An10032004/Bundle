import { useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useLoaderData, useNavigate, useSubmit } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

interface BundleData {
  id: string;
  name: string;
  bundleId: string;
  status: "Active" | "Draft" | "Archived";
  itemCount: number;
  price: number;
  inventory: string | number;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  const bundles = await db.bundle.findMany({
    where: {
      shop: session.shop,
    },
    include: {
      items: true,
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const bundlesData: BundleData[] = [];
  let seq = 1;
  for (const bundle of bundles) {
    const basePrice = bundle.items.length * 25; // Placeholder

    // Calculate final price after discount
    let finalPrice = basePrice;
    if (bundle.discountType && bundle.discountValue) {
      if (bundle.discountType === "percentage") {
        finalPrice = basePrice - (basePrice * bundle.discountValue) / 100;
      } else if (bundle.discountType === "fixed") {
        finalPrice = basePrice - bundle.discountValue;
      }
    }

    // Fetch inventory for bundle items from Shopify Admin API
    let inventory: string | number = 0;
    try {
      const inventories: number[] = [];

      for (const item of bundle.items) {
        try {
          const response = await admin.graphql(
            `#graphql
            query getProduct($id: ID!) {
              product(id: $id) {
                variants(first: 10) {
                  nodes {
                    id
                    inventoryQuantity
                  }
                }
              }
            }`,
            { variables: { id: item.productId } },
          );

          const data = await response.json();
          const product = data.data?.product;
          if (
            product &&
            product.variants &&
            product.variants.nodes.length > 0
          ) {
            // Use the first variant's inventory as a simple heuristic
            const qty = product.variants.nodes[0].inventoryQuantity;
            inventories.push(typeof qty === "number" ? qty : 0);
          } else {
            inventories.push(0);
          }
        } catch (err) {
          console.error(
            `Error fetching inventory for product ${item.productId}:`,
            err,
          );
          inventories.push(0);
        }
      }

      if (inventories.length > 0) {
        // For bundle availability, the limiting factor is the minimum inventory
        const minInv = Math.max(0, Math.min(...inventories));
        inventory = minInv > 0 ? `${minInv} in stock` : minInv === 0 ? "0 in stock" : "--";
      } else {
        inventory = "--";
      }
    } catch (err) {
      console.error("Error fetching inventories for bundle:", err);
      inventory = "--";
    }

    // Generate bundleId like BN-25-001 (using 2025 as per context)
    const year = "25";
    const bundleId = `BN-${year}-${seq.toString().padStart(3, '0')}`;

    // Map status (heuristic: active -> Active, !active -> Draft; for Archived, add logic if needed)
    let status: "Active" | "Draft" | "Archived" = bundle.active ? "Active" : "Draft";

    bundlesData.push({
      id: bundle.id,
      name: bundle.name,
      bundleId,
      status,
      itemCount: bundle.items.length,
      price: Math.max(0, finalPrice),
      inventory,
    });
    seq++;
  }

  return { bundles: bundlesData };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const action = formData.get("action");
  const bundleId = formData.get("bundleId") as string;

  if (action === "delete" && bundleId) {
    try {
      await db.bundle.delete({
        where: {
          id: bundleId,
          shop: session.shop,
        },
      });
      return { success: true };
    } catch (error) {
      console.error("Error deleting bundle:", error);
      return { error: "Failed to delete bundle" };
    }
  }

  return { error: "Invalid action" };
};

export default function Index() {
  const { bundles } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const submit = useSubmit();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "Active" | "Draft" | "Archived">("all");
  const [sortOption, setSortOption] = useState<"name" | "date" | "price">("date");
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 5;
  const [deletingBundle, setDeletingBundle] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  const handleEdit = (bundleId: string) => {
    navigate(`/app/bundles/${bundleId}/edit`);
  };

  const handleDeleteClick = (bundleId: string, bundleName: string) => {
    setDeletingBundle({ id: bundleId, name: bundleName });
    setDeleteConfirmText("");
  };

  const confirmDelete = () => {
    if (deletingBundle) {
      const formData = new FormData();
      formData.append("action", "delete");
      formData.append("bundleId", deletingBundle.id);
      submit(formData, { method: "post" });
      setDeletingBundle(null);
      setDeleteConfirmText("");
    }
  };

  // Sorting logic
  const sortedBundles = [...bundles].sort((a, b) => {
    switch (sortOption) {
      case "name":
        return a.name.localeCompare(b.name);
      case "date":
        // Assuming bundles have createdAt, but since not in interface, fallback to id or index
        return a.id.localeCompare(b.id);
      case "price":
        return a.price - b.price;
      default:
        return 0;
    }
  });

  const filteredBundles = sortedBundles.filter((bundle) => {
    const matchesSearch =
      bundle.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      bundle.bundleId.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesStatus =
      statusFilter === "all" || bundle.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  const totalPages = Math.ceil(filteredBundles.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedBundles = filteredBundles.slice(startIndex, endIndex);

  const handleNextPage = () => {
    if (currentPage < totalPages) {
      setCurrentPage(currentPage + 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handlePreviousPage = () => {
    if (currentPage > 1) {
      setCurrentPage(currentPage - 1);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handlePageClick = (page: number) => {
    setCurrentPage(page);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Generate page numbers like 1 2 3 ...
  const renderPageNumbers = () => {
    const pages = [];
    const maxVisible = 5;
    let startPage = Math.max(1, currentPage - 2);
    let endPage = Math.min(totalPages, startPage + maxVisible - 1);

    if (endPage - startPage < maxVisible - 1) {
      startPage = Math.max(1, endPage - maxVisible + 1);
    }

    for (let i = startPage; i <= endPage; i++) {
      pages.push(
        <s-button
          key={i}
          variant={i === currentPage ? "primary" : "plain"}
          onClick={() => handlePageClick(i)}
          style={{ minWidth: "auto", padding: "4px 8px" }}
        >
          {i}
        </s-button>
      );
    }

    if (startPage > 1) {
      pages.unshift(
        <span key="ellipsis-start" style={{ padding: "4px 8px" }}>...</span>
      );
      pages.unshift(
        <s-button
          key={1}
          variant="plain"
          onClick={() => handlePageClick(1)}
          style={{ minWidth: "auto", padding: "4px 8px" }}
        >
          1
        </s-button>
      );
    }

    if (endPage < totalPages) {
      pages.push(<span key="ellipsis-end" style={{ padding: "4px 8px" }}>...</span>);
      pages.push(
        <s-button
          key={totalPages}
          variant="plain"
          onClick={() => handlePageClick(totalPages)}
          style={{ minWidth: "auto", padding: "4px 8px" }}
        >
          {totalPages}
        </s-button>
      );
    }

    return pages;
  };

  return (
    <s-page heading="Product Bundles">
      <s-modal
        id="delete-modal"
        heading="Delete bundle?"
        open={!!deletingBundle}
      >
        <s-stack gap="base">
          <s-paragraph>
            {/* eslint-disable-next-line react/no-unescaped-entities */}
            Are you sure you want to delete "{deletingBundle?.name}"? This
            action cannot be undone.
          </s-paragraph>

          <s-text-field
            label={`Type "${deletingBundle?.name}" to confirm`}
            value={deleteConfirmText}
            onInput={(e) =>
              setDeleteConfirmText((e.target as HTMLInputElement).value)
            }
            placeholder="Enter bundle name"
          />
        </s-stack>

        <s-button
          slot="secondary-actions"
          commandFor="delete-modal"
          command="--hide"
          onClick={() => {
            setDeletingBundle(null);
            setDeleteConfirmText("");
          }}
        >
          Cancel
        </s-button>
        <s-button
          slot="primary-action"
          variant="primary"
          tone="critical"
          commandFor="delete-modal"
          command="--hide"
          onClick={confirmDelete}
          disabled={deleteConfirmText !== deletingBundle?.name}
        >
          Delete bundle
        </s-button>
      </s-modal>

      
      <div
        style={{marginBottom:"15px"}}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
          <s-heading ><h1>Product Bundles</h1></s-heading>
          <s-button
            variant="primary"
            icon="plus"
            onClick={() => navigate("/app/bundles/new")}
          >
            Create bundle
          </s-button>
        </div>
        <s-paragraph>
          Manage your active discounts and grouped products. Create offers
          that increase your average order value.
        </s-paragraph>
    
      </div>
        
      <s-section>
        
              <div
                style={{
                  display: "flex",
                  gap: "12px",
                  alignItems: "center",
                }}
              >
                <s-text-field
                  placeholder="Search bundles by name, ID, or tag..."
                  value={searchTerm}
                  onInput={(e) =>
                    setSearchTerm((e.target as HTMLInputElement).value)
                  }
                  icon="search"
                  style={{ flex: 1, maxWidth: "400px" }}
                />
                <s-button commandFor="status-filter-menu" icon="filter">
                  Filter
                </s-button>
                <s-menu
                  id="status-filter-menu"
                  accessibilityLabel="Filter by status"
                >
                  <s-button onClick={() => setStatusFilter("all")}>
                    All
                  </s-button>
                  <s-button onClick={() => setStatusFilter("Active")}>
                    Active
                  </s-button>
                  <s-button onClick={() => setStatusFilter("Draft")}>
                    Draft
                  </s-button>
                  <s-button onClick={() => setStatusFilter("Archived")}>
                    Archived
                  </s-button>
                </s-menu>
                <s-button commandFor="sort-menu" icon="sort">
                  Sort
                </s-button>
                <s-menu id="sort-menu" accessibilityLabel="Sort bundles">
                  <s-button onClick={() => setSortOption("name")}>
                    By name
                  </s-button>
                  <s-button onClick={() => setSortOption("date")}>
                    By date
                  </s-button>
                  <s-button onClick={() => setSortOption("price")}>
                    By price
                  </s-button>
                </s-menu>
              </div>
            
        </s-section>
      <s-section>
        {bundles.length === 0 ? (
          <div
            style={{
              backgroundColor: "#fff",
              border: "1px solid #e5e7eb",
              borderRadius: "8px",
              padding: "48px 24px",
              textAlign: "center",
            }}
          >
            <div style={{ marginBottom: "16px", fontSize: "48px" }}>📦</div>
            <s-heading>No bundles yet</s-heading>
            <s-paragraph>
              Create your first product bundle to start offering discounts and
              increasing your average order value.
            </s-paragraph>
            <div style={{ marginTop: "24px" }}>
              <s-button
                variant="primary"
                icon="plus"
                onClick={() => navigate("/app/bundles/new")}
              >
                Create your first bundle
              </s-button>
            </div>
          </div>
        ) : (
          <div
            style={{
              backgroundColor: "#fff",
              border: "1px solid #e5e7eb",
              borderRadius: "8px",
              overflow: "hidden",
            }}
          >
            
            <div style={{ padding: "0" }}>
              <s-table>
                <s-table-header-row>
                  <s-table-header listSlot="primary">BUNDLE NAME</s-table-header>
                  <s-table-header listSlot="inline">STATUS</s-table-header>
                  <s-table-header format="numeric" listSlot="labeled">
                    PRODUCTS
                  </s-table-header>
                  <s-table-header format="numeric" listSlot="labeled">
                    INVENTORY
                  </s-table-header>
                  <s-table-header format="numeric" listSlot="labeled">
                    PRICE
                  </s-table-header>
                  <s-table-header listSlot="inline">ACTIONS</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {paginatedBundles.map((bundle) => (
                    <s-table-row key={bundle.id}>
                      <s-table-cell>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "12px",
                          }}
                        >
                          <div
                            style={{
                              width: "40px",
                              height: "40px",
                              borderRadius: "4px",
                              backgroundColor: "#f3f4f6",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: "20px",
                            }}
                          >
                            
                          </div>
                          <div>
                            <s-heading size="small">{bundle.name}</s-heading>
                            <s-text tone="subdued" size="small">
                              ID# {bundle.bundleId}
                            </s-text>
                          </div>
                        </div>
                      </s-table-cell>
                      <s-table-cell>
                        <s-badge
                          tone={
                            bundle.status === "Active"
                              ? "success"
                              : bundle.status === "Draft"
                              ? "warning"
                              : "subdued"
                          }
                        >
                          {bundle.status}
                        </s-badge>
                      </s-table-cell>
                      <s-table-cell>
                        <s-text>{bundle.itemCount} items</s-text>
                      </s-table-cell>
                      <s-table-cell>
                        <s-text>{typeof bundle.inventory === "string" ? bundle.inventory : `${bundle.inventory} in stock`}</s-text>
                      </s-table-cell>
                      <s-table-cell>
                        <s-text>${bundle.price.toFixed(2)}</s-text>
                      </s-table-cell>
                      <s-table-cell>
                        <div style={{ display: "flex", gap: "8px" }}>
                          <s-button
                            icon="edit"
                            variant="tertiary"
                            onClick={() => handleEdit(bundle.id)}
                          />
                          <s-button
                            icon="delete"
                            variant="tertiary"
                            tone="critical"
                            commandFor="delete-modal"
                            onClick={() =>
                              handleDeleteClick(bundle.id, bundle.name)
                            }
                          />
                        </div>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "16px",
                borderTop: "1px solid var(--s-color-border)",
              }}
            >
              <s-text tone="neutral">
                Showing {startIndex + 1} to {Math.min(endIndex, filteredBundles.length)} of{" "}
                {filteredBundles.length} results
              </s-text>
              {totalPages > 1 && (
                <div
                  style={{ display: "flex", gap: "4px", alignItems: "center" }}
                >
                  <s-button
                    icon="chevron-left"
                    variant="tertiary"
                    onClick={handlePreviousPage}
                    disabled={currentPage === 1}
                  />
                  {renderPageNumbers()}
                  <s-button
                    icon="chevron-right"
                    variant="tertiary"
                    onClick={handleNextPage}
                    disabled={currentPage === totalPages}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
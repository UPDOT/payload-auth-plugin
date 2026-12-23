import { CollectionConfig } from "payload"
export const generateAPIKeysCollection = (
  existingCollections: CollectionConfig[],
): CollectionConfig<"apiKeys"> => ({
  slug: "apiKeys",
  access: {
    admin: () => false,
    create: () => false,
    delete: () => false,
    read: () => false,
    update: () => false,
  },
  fields: [
    {
      name: "collections",
      label: "Collections",
      admin: {
        description:
          "Select the collections to protect operations with API Key",
      },
      type: "array",
      fields: [
        {
          name: "collection",
          type: "select",
          options: existingCollections.map((col) => ({
            label: (col.labels?.plural ?? col.labels?.singular) as string,
            value: col.slug,
          })),
        },
      ],
    },
  ],
})

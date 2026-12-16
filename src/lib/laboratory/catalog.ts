export interface LaboratoryCatalog {
  tests: { id: string; testCode: string; name: string; status: string }[];
  methods: { id: string; laboratoryTestId: string; methodCode: string; name: string; status: string }[];
  versions: { id: string; laboratoryMethodId: string; versionLabel: string }[];
}

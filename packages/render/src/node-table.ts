const PAGE_BITS = 10;
const PAGE = 1 << PAGE_BITS;

/** What Babylon numbers from one count per process: nodes, Materials, textures. */
type Numbered = { readonly uniqueId: number };

/**
 * A value per Babylon node, by its `uniqueId`: two array reads, where a Map hashes the node and a field on the node itself
 * gives the meshes that have one another shape than those that do not, which every hot read of any mesh then pays for. An
 * id can be written (`uniqueId` is public), so a value must say whose it is, and the reader asks. Pages without a value
 * left are kept: what they hold is `undefined`.
 */
export class NodeTable<T> {
  private readonly pages: (T | undefined)[][] = [];

  get(node: Numbered): T | undefined {
    const id = node.uniqueId, page = this.pages[id >>> PAGE_BITS];
    return page === undefined ? undefined : page[id & (PAGE - 1)];
  }

  set(node: Numbered, value: T | undefined): void {
    const id = node.uniqueId, at = id >>> PAGE_BITS;
    let page = this.pages[at];
    if (!page) {
      if (value === undefined) return;
      // Filled to `at`, so the list of pages stays a plain array.
      while (this.pages.length < at) this.pages.push(NO_PAGE as (T | undefined)[]);
      page = this.pages[at] = new Array<T | undefined>(PAGE).fill(undefined);
    } else if (page === NO_PAGE) {
      if (value === undefined) return;
      page = this.pages[at] = new Array<T | undefined>(PAGE).fill(undefined);
    }
    page[id & (PAGE - 1)] = value;
  }

  clear(): void {
    this.pages.length = 0;
  }
}

/** Stands for the pages before the first used one: it holds nothing. */
const NO_PAGE: undefined[] = [];

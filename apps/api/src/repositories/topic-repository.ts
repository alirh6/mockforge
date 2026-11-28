import type { Difficulty, Track } from '@mockforge/contracts';
import type { PrismaClient, TopicBank } from '@prisma/client';

export interface TopicFilter {
  track?: Track;
  difficulty?: Difficulty;
}

/** Read access to the seeded drill library. */
export class TopicRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  list(filter: TopicFilter = {}): Promise<TopicBank[]> {
    return this.prisma.topicBank.findMany({
      where: {
        isArchived: false,
        ...(filter.track !== undefined ? { track: filter.track } : {}),
        ...(filter.difficulty !== undefined ? { difficulty: filter.difficulty } : {}),
      },
      orderBy: [{ track: 'asc' }, { sortOrder: 'asc' }],
    });
  }

  async bySlug(slug: string): Promise<TopicBank | null> {
    return this.prisma.topicBank.findUnique({ where: { slug } });
  }

  async byId(id: string): Promise<TopicBank | null> {
    return this.prisma.topicBank.findUnique({ where: { id } });
  }
}

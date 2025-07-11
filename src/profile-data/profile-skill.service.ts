import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { CreateSkillItemDto, SkillItemDto, UpdateSkillItemDto } from './dto';
import { LoggerService } from 'src/logger/logger.service';

@Injectable()
export class ProfileSkillService {
  constructor(
    private prisma: PrismaService,
    private configService: ConfigService, // Added ConfigService injection
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/skill');
    this.logger.log('ProfileSkillService initialized');
  }

  async addSkillItem(
    auth0UserId: string,
    data: CreateSkillItemDto,
  ): Promise<SkillItemDto> {
    this.logger.log(
      `Adding skill item for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
    });
    if (!user) {
      this.logger.warn(
        `User not found for auth0UserId: ${auth0UserId} when adding skill.`,
      );
      throw new NotFoundException(`User not found.`);
    }

    const maxOrderResult = await this.prisma.profileSkill.aggregate({
      _max: { display_order: true },
      where: { auth0_user_id: auth0UserId },
    });
    const nextDisplayOrder = (maxOrderResult._max.display_order ?? -1) + 1;

    const newSkill = await this.prisma.profileSkill.create({
      data: {
        auth0_user_id: auth0UserId,
        skill_name: data.skill_name,
        category: data.category,
        proficiency: data.proficiency,
        display_order: nextDisplayOrder,
      },
    });
    return {
      id: newSkill.id,
      skill_name: newSkill.skill_name,
      category: newSkill.category ?? undefined,
      proficiency: newSkill.proficiency ?? undefined,
      display_order: newSkill.display_order,
      created_at: newSkill.created_at,
      updated_at: newSkill.updated_at,
    };
  }

  async getSkillItems(auth0UserId: string): Promise<SkillItemDto[]> {
    this.logger.log(`Getting skill items for user ${auth0UserId}`);
    const skills = await this.prisma.profileSkill.findMany({
      where: { auth0_user_id: auth0UserId },
      orderBy: { display_order: 'asc' },
    });
    return skills.map((skill) => ({
      id: skill.id,
      skill_name: skill.skill_name,
      category: skill.category ?? undefined,
      proficiency: skill.proficiency ?? undefined,
      display_order: skill.display_order,
      created_at: skill.created_at,
      updated_at: skill.updated_at,
    }));
  }

  async getSkillItem(
    auth0UserId: string,
    itemId: string,
  ): Promise<SkillItemDto | null> {
    // Return type updated to include null
    this.logger.log(`Getting skill item ${itemId} for user ${auth0UserId}`);
    const skill = await this.prisma.profileSkill.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!skill) {
      this.logger.warn(
        `Skill item ${itemId} not found for user ${auth0UserId}`,
      );
      // As per original method, it can return null if not found,
      // but the example in profile-data.service.ts throws NotFoundException.
      // Sticking to the provided signature which implies null return for not found.
      // However, the original implementation throws. For consistency with other getXItem methods,
      // it should throw. Let's adjust to throw for now, can be changed if null is truly desired.
      // Re-checking instructions: "Ensure the method signatures, DTOs, and return types remain identical"
      // The provided signature in the prompt is `Promise<SkillItemDto | null>`
      // The code in profile-data.service.ts for getSkillItem is `Promise<SkillItemDto>` and throws.
      // Let's follow the prompt's signature.
      return null;
    }
    return {
      id: skill.id,
      skill_name: skill.skill_name,
      category: skill.category ?? undefined,
      proficiency: skill.proficiency ?? undefined,
      display_order: skill.display_order,
      created_at: skill.created_at,
      updated_at: skill.updated_at,
    };
  }

  async updateSkillItem(
    auth0UserId: string,
    itemId: string,
    data: UpdateSkillItemDto,
  ): Promise<SkillItemDto> {
    this.logger.log(
      `Updating skill item ${itemId} for user ${auth0UserId}, data: ${JSON.stringify(
        data,
      )}`,
    );
    const existingItem = await this.prisma.profileSkill.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Skill item ${itemId} not found for user ${auth0UserId} during update.`,
      );
      throw new NotFoundException(
        `Skill item not found or does not belong to user.`,
      );
    }

    const updatedSkill = await this.prisma.profileSkill.update({
      where: { id: itemId },
      data: {
        skill_name: data.skill_name,
        category: data.category,
        proficiency: data.proficiency,
        // display_order is not part of UpdateSkillItemDto, so it's not updated here
        // This matches the original implementation in profile-data.service.ts
      },
    });
    return {
      id: updatedSkill.id,
      skill_name: updatedSkill.skill_name,
      category: updatedSkill.category ?? undefined,
      proficiency: updatedSkill.proficiency ?? undefined,
      display_order: updatedSkill.display_order, // display_order is returned
      created_at: updatedSkill.created_at,
      updated_at: updatedSkill.updated_at,
    };
  }

  async deleteSkillItem(auth0UserId: string, itemId: string): Promise<void> {
    this.logger.log(`Deleting skill item ${itemId} for user ${auth0UserId}`);
    const existingItem = await this.prisma.profileSkill.findUnique({
      where: { id: itemId, auth0_user_id: auth0UserId },
    });
    if (!existingItem) {
      this.logger.warn(
        `Skill item ${itemId} not found for user ${auth0UserId} during delete.`,
      );
      throw new NotFoundException(
        `Skill item not found or does not belong to user.`,
      );
    }
    await this.prisma.profileSkill.delete({
      where: { id: itemId },
    });
  }
}

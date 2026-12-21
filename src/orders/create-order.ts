import { BadRequestException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Coordinates } from '../auth/requests.js';

const maxInt = 2147483647;
export class LineItem {
  @ApiProperty({ minLength: 1, maxLength: 200 })
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: maxInt })
  @IsInt()
  @Min(1)
  @Max(maxInt)
  quantity!: number;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: maxInt })
  @IsInt()
  @Min(0)
  @Max(maxInt)
  unit_price!: number;
}

export class CreateOrder {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  restaurant_id!: string;

  @ApiProperty({ type: Coordinates })
  @IsObject()
  @ValidateNested()
  @Type(() => Coordinates)
  delivery!: Coordinates;

  @ApiProperty({ type: [LineItem], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => LineItem)
  items!: LineItem[];
}

// Reject combined duplicate headers as well as whitespace and control characters.
export const keyPattern = /^[!-\x2b\x2d-~]{1,255}$/;
export function normalize(input: CreateOrder, key: string | undefined) {
  if (typeof key !== 'string' || !keyPattern.test(key))
    throw new BadRequestException();
  let total = 0;
  const items = input.items.map(({ name, quantity, unit_price }) => {
    name = name.trim();
    if (!name || name.includes('\0') || Buffer.from(name).toString() !== name)
      throw new BadRequestException();
    total += quantity * unit_price;
    // Every term is nonnegative. Accepted totals are always exactly representable.
    if (total > maxInt) throw new BadRequestException();
    return { name, quantity, unit_price };
  });
  if (!total) throw new BadRequestException();
  const { lat, lng } = input.delivery;
  return {
    key,
    total,
    body: {
      restaurant_id: input.restaurant_id.toLowerCase(),
      delivery: { lat, lng },
      items,
    },
  };
}

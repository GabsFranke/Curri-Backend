import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import { TemplateStylesController } from './template-styles.controller';

/** The route handlers of the controller with the HTTP method each answers. */
const routes = () =>
  Object.getOwnPropertyNames(TemplateStylesController.prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => ({
      name,
      method: Reflect.getMetadata(
        METHOD_METADATA,
        (
          TemplateStylesController.prototype as unknown as Record<
            string,
            object
          >
        )[name],
      ) as RequestMethod,
    }));

describe('TemplateStylesController', () => {
  it('has the two read routes and no write route', () => {
    expect(routes()).toEqual([
      { name: 'getTemplateStyles', method: RequestMethod.GET },
      { name: 'getTemplateStyleById', method: RequestMethod.GET },
    ]);
  });
});

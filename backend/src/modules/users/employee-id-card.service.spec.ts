// Loaded first: the entities import each other, and this order resolves the cycle.
import './entities/user.entity';
import { NotFoundException } from '@nestjs/common';
import { EmployeeIdCardService } from './employee-id-card.service';

const EMPLOYEE = {
  id: 'user-1',
  firstName: 'Asha',
  lastName: 'Verma',
  employeeId: 'EE-0001',
  status: 'ACTIVE',
  designation: 'site_engineer',
  dateOfJoining: '2024-01-15',
  profilePicture: 'users/photo.png',
  aadharNumber: '123456789012',
  panNumber: 'ABCDE1234F',
  dateOfBirth: '1990-05-15',
  bloodGroup: 'O+',
  contactNumber: '9876543210',
};

const setup = (employee: object | null) => {
  const userRepository = { findOne: jest.fn().mockResolvedValue(employee) };
  const filesService = { getFileContent: jest.fn().mockResolvedValue(Buffer.from('photo')) };
  const service = new EmployeeIdCardService(
    userRepository as any,
    { findOne: jest.fn().mockResolvedValue({ id: 'config-1' }) } as any,
    {
      findOne: jest
        .fn()
        .mockResolvedValue({ value: [{ value: 'site_engineer', label: 'Site Engineer' }] }),
    } as any,
    filesService as any,
  );
  return { service, userRepository, filesService };
};

describe('EmployeeIdCardService', () => {
  it('shows no date of birth or government ID on the public page', async () => {
    const { service, userRepository } = setup(EMPLOYEE);

    await expect(service.getPublicIdCard('user-1')).resolves.toEqual({
      id: 'user-1',
      name: 'Asha Verma',
      employeeCode: 'EE-0001',
      isActive: true,
      designation: 'Site Engineer',
      dateOfJoining: '2024-01-15',
      hasPhoto: true,
    });
    expect(userRepository.findOne).toHaveBeenCalledWith({
      where: { id: 'user-1', isSystemUser: false },
    });
  });

  it('hides the details and photo of someone who has left', async () => {
    const { service, filesService } = setup({ ...EMPLOYEE, status: 'ARCHIVED' });

    await expect(service.getPublicIdCard('user-1')).resolves.toEqual({
      id: 'user-1',
      name: 'Asha Verma',
      employeeCode: 'EE-0001',
      isActive: false,
      designation: null,
      dateOfJoining: null,
      hasPhoto: false,
    });
    await expect(service.getPhoto('user-1')).rejects.toThrow(NotFoundException);
    expect(filesService.getFileContent).not.toHaveBeenCalled();
  });

  it('adds date of birth and blood group on the card itself, but no government ID', async () => {
    const { service } = setup(EMPLOYEE);
    const card = await service.getIdCard('user-1');
    expect(card).toMatchObject({
      name: 'Asha Verma',
      dateOfBirth: '1990-05-15',
      bloodGroup: 'O+',
    });
    expect(card).not.toHaveProperty('aadharNumber');
    expect(card).not.toHaveProperty('panNumber');
  });

  it('drops them from the card of someone who has left', async () => {
    const { service } = setup({ ...EMPLOYEE, status: 'ARCHIVED' });
    await expect(service.getIdCard('user-1')).resolves.toMatchObject({
      isActive: false,
      dateOfBirth: null,
      bloodGroup: null,
    });
  });

  it('serves the photo of an active employee', async () => {
    const { service } = setup(EMPLOYEE);
    await expect(service.getPhoto('user-1')).resolves.toEqual({
      content: Buffer.from('photo'),
      contentType: 'image/png',
    });
  });

  it('rejects an unknown id', async () => {
    const { service } = setup(null);
    await expect(service.getPublicIdCard('nope')).rejects.toThrow(NotFoundException);
  });
});

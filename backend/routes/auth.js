const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const auth = require('../middleware/auth');
const geocodeAddress = require('../utils/geocodeAddress');

const router = express.Router();

const signToken = (user) =>
  jwt.sign({ id: user._id, role: user.role, email: user.email }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '7d'
  });

router.post('/register', async (req, res) => {
  try {
    const { name, email, password, role, phone, address, organizationName, animalType, industryType } =
      req.body;

    if (!String(address || '').trim()) {
      return res.status(400).json({ success: false, data: {}, message: 'Address is required' });
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        data: {},
        message: 'User already exists with this email'
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const location = await geocodeAddress(address);

    const user = await User.create({
      name,
      email,
      password: hashedPassword,
      role,
      phone,
      address,
      organizationName,
      animalType,
      industryType,
      isVerified: role === 'restaurant',
      location
    });

    const token = signToken(user);

    return res.status(201).json({
      success: true,
      data: {
        token,
        user: {
          ...user.toObject(),
          password: undefined
        }
      },
      message: 'Registration successful'
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      data: {},
      message: error.message || 'Failed to register user'
    });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });

    if (!user) {
      return res.status(400).json({
        success: false,
        data: {},
        message: 'Invalid email or password'
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({
        success: false,
        data: {},
        message: 'Invalid email or password'
      });
    }

    const token = signToken(user);

    return res.json({
      success: true,
      data: {
        token,
        user: {
          ...user.toObject(),
          password: undefined
        }
      },
      message: 'Login successful'
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      data: {},
      message: error.message || 'Failed to login'
    });
  }
});

router.get('/me', auth, async (req, res) => {
  return res.json({
    success: true,
    data: req.user,
    message: 'Current user fetched successfully'
  });
});

router.put('/profile', auth, async (req, res) => {
  try {
    const editableFields = [
      'name',
      'email',
      'phone',
      'address',
      'organizationName',
      'animalType',
      'industryType'
    ];
    const update = {};

    for (const field of editableFields) {
      if (Object.prototype.hasOwnProperty.call(req.body, field)) {
        update[field] = String(req.body[field] || '').trim();
      }
    }

    if (update.name !== undefined && !update.name) {
      return res.status(400).json({ success: false, data: {}, message: 'Name is required' });
    }

    if (update.email !== undefined) {
      update.email = update.email.toLowerCase();
      if (!update.email) {
        return res.status(400).json({ success: false, data: {}, message: 'Email is required' });
      }
      const existingUser = await User.findOne({ email: update.email, _id: { $ne: req.user._id } });
      if (existingUser) {
        return res.status(409).json({ success: false, data: {}, message: 'That email is already in use' });
      }
    }

    const nextAddress = update.address ?? req.user.address;
    if (!String(nextAddress || '').trim()) {
      return res.status(400).json({ success: false, data: {}, message: 'Address is required' });
    }

    const coordinates = req.user.location?.coordinates;
    const hasCoordinates = Array.isArray(coordinates) && coordinates.length === 2 &&
      coordinates.every(Number.isFinite) && !(coordinates[0] === 0 && coordinates[1] === 0);
    const hasLegacyDefaultCoordinates = coordinates?.[0] === 77.5946 && coordinates?.[1] === 12.9716;
    if (
      (update.address !== undefined && update.address !== req.user.address) ||
      !hasCoordinates ||
      hasLegacyDefaultCoordinates
    ) {
      update.location = await geocodeAddress(nextAddress);
    }

    const { currentPassword, newPassword } = req.body;
    if (newPassword) {
      if (!currentPassword) {
        return res.status(400).json({ success: false, data: {}, message: 'Enter your current password to set a new one' });
      }
      const passwordUser = await User.findById(req.user._id).select('password');
      const passwordMatches = await bcrypt.compare(currentPassword, passwordUser.password);
      if (!passwordMatches) {
        return res.status(400).json({ success: false, data: {}, message: 'Current password is incorrect' });
      }
      if (String(newPassword).length < 8) {
        return res.status(400).json({ success: false, data: {}, message: 'New password must be at least 8 characters' });
      }
      update.password = await bcrypt.hash(newPassword, 10);
    }

    const user = await User.findByIdAndUpdate(req.user._id, update, {
      new: true,
      runValidators: true
    }).select('-password');

    return res.json({ success: true, data: user, message: 'Profile updated successfully' });
  } catch (error) {
    const status = error.statusCode || (error.name === 'ValidationError' ? 400 : error.code === 11000 ? 409 : 500);
    return res.status(status).json({
      success: false,
      data: {},
      message: error.message || 'Failed to update profile'
    });
  }
});

module.exports = router;

